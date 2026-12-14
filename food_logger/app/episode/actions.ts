"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requireEditableSubject } from "@/lib/subjects/active";

const SaveEpisodeSchema = z.object({
  startedAt: z.string().datetime({ offset: true }),
  /** Null means the episode is still going on. */
  endedAt: z.string().datetime({ offset: true }).nullable().optional(),
  symptoms: z.array(z.string().min(1).max(60)).max(20),
  severity: z.number().int().min(1).max(10).nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
  /**
   * Set once the person has been shown the near-duplicate warning and chosen to
   * go ahead. Two genuine episodes really can happen within a quarter of an
   * hour, so this is a question, not a rule.
   */
  allowNearDuplicate: z.boolean().optional(),
  glucoseMmolL: z.number().positive().max(60).nullable().optional(),
  pulseBpm: z.number().int().min(20).max(300).nullable().optional(),
  bpSystolic: z.number().int().min(40).max(300).nullable().optional(),
  bpDiastolic: z.number().int().min(20).max(200).nullable().optional(),
});

export type SaveEpisodeInput = z.input<typeof SaveEpisodeSchema>;

export async function saveEpisode(input: SaveEpisodeInput) {
  const parsed = SaveEpisodeSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues.map((i) => i.message).join("; ") };
  }

  const { startedAt, endedAt, symptoms, severity, notes, glucoseMmolL, pulseBpm, bpSystolic, bpDiastolic } =
    parsed.data;
  // Mirrors the DB constraint so the user gets a sentence rather than a
  // Postgres error string.
  if ((bpSystolic == null) !== (bpDiastolic == null)) {
    return { ok: false, error: "Blood pressure needs both numbers, or neither." };
  }


  // Checked here as well as by the DB constraint so the user gets a sentence
  // rather than a Postgres error string.
  if (endedAt && new Date(endedAt) < new Date(startedAt)) {
    return { ok: false, error: "The episode can't end before it started." };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Not signed in." };

  const access = await requireEditableSubject(supabase);
  if (!access.ok) return { ok: false, error: access.error };
  const { subject } = access;

  // A second episode a few minutes from an existing one is almost always the
  // same event entered twice -- typically once with the one-tap button and once
  // through the form. Refusing with a sentence that names the existing entry is
  // better than a silent duplicate, because the duplicate is invisible until an
  // analysis quietly counts it twice.
  const windowStart = new Date(
    new Date(startedAt).getTime() - NEAR_DUPLICATE_MINUTES * 60_000,
  ).toISOString();
  const windowEnd = new Date(
    new Date(startedAt).getTime() + NEAR_DUPLICATE_MINUTES * 60_000,
  ).toISOString();

  const { data: nearby } = await supabase
    .from("episodes")
    .select("id")
    .eq("subject_id", subject.id)
    .gte("started_at", windowStart)
    .lte("started_at", windowEnd)
    .limit(1)
    .maybeSingle();

  if (nearby && !parsed.data.allowNearDuplicate) {
    // Asked rather than refused. Blocking outright would be wrong twice over:
    // two real episodes can occur close together, and anyone testing the app
    // needs to be able to create entries in quick succession.
    return {
      ok: false,
      nearDuplicate: true,
      error: `There's already an episode logged within ${NEAR_DUPLICATE_MINUTES} minutes of that time. It's usually the same one entered twice — but if this really is a separate episode, you can log it anyway.`,
    };
  }

  const { data, error } = await supabase
    .from("episodes")
    .insert({
      subject_id: subject.id,
      recorded_by: user.id,
      started_at: startedAt,
      ended_at: endedAt ?? null,
      symptoms,
      severity: severity ?? null,
      notes: notes || null,
      glucose_mmol_l: glucoseMmolL ?? null,
      pulse_bpm: pulseBpm ?? null,
      bp_systolic: bpSystolic ?? null,
      bp_diastolic: bpDiastolic ?? null,
    })
    .select("id")
    .single();

  if (error) return { ok: false, error: error.message };

  revalidatePath("/history");
  revalidatePath("/episode");
  return { ok: true, episodeId: data.id };
}

/**
 * Start an episode with nothing but a timestamp.
 *
 * The full form asks for at least one symptom before it will save, which is the
 * wrong demand to make of someone who has just become confused and foggy --
 * exactly the state this app exists to record. The moment it started is the
 * single most valuable fact, because every latency downstream is measured from
 * it, and it is the one thing that cannot be reconstructed accurately an hour
 * later.
 *
 * So the detail is collected afterwards, and `endEpisode` refuses to close an
 * episode that still has none: open without detail is fine, closed without it
 * is not.
 */
export async function startEpisode() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Not signed in." };

  const access = await requireEditableSubject(supabase);
  if (!access.ok) return { ok: false, error: access.error };
  const { subject } = access;

  // An episode already running is not a second episode, and neither is one that
  // only just finished. Returning the existing row keeps a panicked double-tap
  // from splitting one event into two, which would halve both durations and
  // invent a gap between them.
  //
  // The open-episode check alone was not enough: a real diary ended up with an
  // 18-second episode created by tapping start and then immediately closing it,
  // followed by a second row for the same event a few seconds later. By then
  // nothing was open, so nothing was detected.
  const recentCutoff = new Date(Date.now() - NEAR_DUPLICATE_MINUTES * 60_000).toISOString();
  const { data: existing } = await supabase
    .from("episodes")
    .select("id")
    .eq("subject_id", subject.id)
    .or(`ended_at.is.null,started_at.gte.${recentCutoff}`)
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (existing) {
    return { ok: true, episodeId: existing.id as string, alreadyOpen: true };
  }

  const { data, error } = await supabase
    .from("episodes")
    .insert({
      subject_id: subject.id,
      recorded_by: user.id,
      started_at: new Date().toISOString(),
      symptoms: [],
    })
    .select("id")
    .single();

  if (error) return { ok: false, error: error.message };

  revalidatePath("/history");
  revalidatePath("/episode");
  return { ok: true, episodeId: data.id as string, alreadyOpen: false };
}

/**
 * Two episodes this close together are one episode recorded twice.
 *
 * Chosen from what actually happened rather than from theory: the diary
 * collected three rows for a single morning's symptoms, and an analysis run
 * spotted it before anyone else did. Duplicates are not a cosmetic problem
 * here -- every one of them inflates the count of episodes an ingredient
 * "preceded", which is the number the whole app exists to produce.
 */
const NEAR_DUPLICATE_MINUTES = 15;

const EndEpisodeSchema = z.object({
  episodeId: z.string().uuid(),
  endedAt: z.string().datetime({ offset: true }),
});

/**
 * Close an ongoing episode.
 *
 * The one-tap counterpart to logging a start while it is happening -- which is
 * the whole reason `ended_at` is nullable rather than a required duration
 * guessed after the fact.
 */
export async function endEpisode(input: z.input<typeof EndEpisodeSchema>) {
  const parsed = EndEpisodeSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid request." };

  const supabase = await createClient();
  const access = await requireEditableSubject(supabase);
  if (!access.ok) return { ok: false, error: access.error };
  const { subject } = access;

  const { data: existing, error: readError } = await supabase
    .from("episodes")
    .select("started_at, symptoms")
    .eq("id", parsed.data.episodeId)
    .eq("subject_id", subject.id)
    .single();

  if (readError || !existing) return { ok: false, error: "Episode not found." };

  // The symptom requirement lives here rather than at save time, so that
  // startEpisode can capture the moment with one tap. A closed episode with no
  // symptoms recorded would be an entry that says something happened without
  // saying what -- unusable in the diary and misleading in any later analysis,
  // where it would count as an event with no described effect.
  if (!existing.symptoms || existing.symptoms.length === 0) {
    return {
      ok: false,
      error: "Add at least one symptom before closing this off.",
    };
  }

  if (new Date(parsed.data.endedAt) < new Date(existing.started_at)) {
    return { ok: false, error: "The episode can't end before it started." };
  }

  // Zero duration is not a short episode, it is a mis-tap. One reached the
  // real diary with ended_at exactly equal to started_at, and it counts as a
  // full episode in every calculation downstream.
  if (new Date(parsed.data.endedAt).getTime() === new Date(existing.started_at).getTime()) {
    return {
      ok: false,
      error: "That would give the episode no duration at all. Adjust the end time, or delete it from History.",
    };
  }

  const { error } = await supabase
    .from("episodes")
    .update({ ended_at: parsed.data.endedAt })
    .eq("id", parsed.data.episodeId)
    .eq("subject_id", subject.id);

  if (error) return { ok: false, error: error.message };

  revalidatePath("/history");
  revalidatePath("/episode");
  return { ok: true };
}
