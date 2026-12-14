"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requireEditableSubject } from "@/lib/subjects/active";

const SaveContextSchema = z.object({
  /** Calendar date in the subject's timezone, computed by the caller. */
  onDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Expected a YYYY-MM-DD date"),
  sleepHours: z.number().min(0).max(24).nullable().optional(),
  sleepQuality: z.number().int().min(1).max(5).nullable().optional(),
  stress: z.number().int().min(1).max(5).nullable().optional(),
  alcoholUnits: z.number().min(0).max(60).nullable().optional(),
  caffeineServings: z.number().int().min(0).max(30).nullable().optional(),
  exerciseMinutes: z.number().int().min(0).max(1440).nullable().optional(),
  unwell: z.boolean().nullable().optional(),
  medications: z.array(z.string().min(1).max(120)).max(30).default([]),
  hydration: z.number().int().min(1).max(5).nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
});

export type SaveContextInput = z.input<typeof SaveContextSchema>;

/**
 * Record, or correct, one day's non-food context.
 *
 * Upserts on (subject, date) so that opening the check-in twice in a day edits
 * the existing row instead of failing on the unique constraint or quietly
 * creating a second one. People do come back later to add the thing they
 * couldn't remember at breakfast.
 */
export async function saveDailyContext(input: SaveContextInput) {
  const parsed = SaveContextSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues.map((i) => i.message).join("; ") };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Not signed in." };

  const access = await requireEditableSubject(supabase);
  if (!access.ok) return { ok: false, error: access.error };
  const { subject } = access;

  const d = parsed.data;

  const { error } = await supabase.from("daily_context").upsert(
    {
      subject_id: subject.id,
      recorded_by: user.id,
      on_date: d.onDate,
      sleep_hours: d.sleepHours ?? null,
      sleep_quality: d.sleepQuality ?? null,
      stress: d.stress ?? null,
      alcohol_units: d.alcoholUnits ?? null,
      caffeine_servings: d.caffeineServings ?? null,
      exercise_minutes: d.exerciseMinutes ?? null,
      unwell: d.unwell ?? null,
      medications: d.medications,
      hydration: d.hydration ?? null,
      notes: d.notes || null,
    },
    { onConflict: "subject_id,on_date" },
  );

  if (error) return { ok: false, error: error.message };

  revalidatePath("/checkin");
  revalidatePath("/log");
  revalidatePath("/history");
  return { ok: true };
}
