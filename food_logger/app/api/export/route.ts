import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getActiveSubject } from "@/lib/subjects/active";
import { formatCsvDate, formatCsvTime } from "@/lib/time";
import { toCsv } from "@/lib/export/csv";
import { KIND_LABEL } from "@/lib/drinks";
import { getGlucoseUnit } from "@/lib/profile";
import { glucoseUnitLabel, toDisplayGlucose } from "@/lib/glucose";
import type { DailyContext } from "@/lib/supabase/schema.types";
import type { EpisodeWithTiming, MealWithTiming } from "@/lib/supabase/schema.types";

export const dynamic = "force-dynamic";

interface IngredientLink {
  meal_id: string;
  ingredients: { name: string } | null;
}

interface Row {
  at: string;
  type: string;
  details: string;
  severity: number | null;
  portionSize: string | null;
  notes: string | null;
  minutesSincePrevious: number | null;
  minutesSinceLastMeal: number | null;
  vitals: string | null;
  context: string | null;
}

/**
 * Every meal and symptom episode as one chronological CSV, meant to be handed
 * to a doctor -- so it favours plain sortable columns over the app's own
 * mobile-first, most-recent-first grouping.
 */
/** Vitals as one readable cell, empty when nothing was measured. */
function describeVitals(e: EpisodeWithTiming, unit: "mmol_l" | "mg_dl"): string | null {
  const parts: string[] = [];
  if (e.glucose_mmol_l !== null) {
    parts.push(`glucose ${toDisplayGlucose(e.glucose_mmol_l, unit)} ${glucoseUnitLabel(unit)}`);
  }
  if (e.pulse_bpm !== null) parts.push(`pulse ${e.pulse_bpm}`);
  if (e.bp_systolic !== null && e.bp_diastolic !== null) {
    parts.push(`BP ${e.bp_systolic}/${e.bp_diastolic}`);
  }
  return parts.length > 0 ? parts.join("; ") : null;
}

/** The day's non-food variables, flattened into one cell. */
function describeContext(c: DailyContext): string | null {
  const parts: string[] = [];
  if (c.sleep_hours !== null) parts.push(`slept ${c.sleep_hours}h`);
  if (c.sleep_quality !== null) parts.push(`sleep quality ${c.sleep_quality}/5`);
  if (c.stress !== null) parts.push(`stress ${c.stress}/5`);
  if (c.alcohol_units !== null) parts.push(`alcohol ${c.alcohol_units}u`);
  if (c.caffeine_servings !== null) parts.push(`caffeine ${c.caffeine_servings}`);
  if (c.exercise_minutes !== null) parts.push(`exercise ${c.exercise_minutes}min`);
  if (c.hydration !== null) parts.push(`hydration ${c.hydration}/5`);
  if (c.unwell !== null) parts.push(c.unwell ? "unwell" : "not unwell");
  if (c.medications.length > 0) parts.push(`meds: ${c.medications.join(", ")}`);
  return parts.length > 0 ? parts.join("; ") : null;
}

export async function GET() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  }

  const subject = await getActiveSubject(supabase);
  if (!subject) {
    return NextResponse.json({ error: "No log to export yet." }, { status: 404 });
  }
  const timeZone = subject.timezone;
  const glucoseUnit = await getGlucoseUnit(supabase);

  // Scoped to one subject deliberately. A CSV that silently merged two people's
  // diaries is not a UI annoyance -- it is the artefact that goes to a doctor.
  const [{ data: meals }, { data: episodes }] = await Promise.all([
    supabase
      .from("v_meals")
      .select("*")
      .eq("subject_id", subject.id)
      .order("eaten_at", { ascending: true }),
    supabase
      .from("v_episodes")
      .select("*")
      .eq("subject_id", subject.id)
      .order("started_at", { ascending: true }),
  ]);

  // The daily context is the reason any of this is interpretable. A clinician
  // reading a run of bad afternoons needs to see the three nights of four-hour
  // sleep alongside them, not in a separate file.
  const { data: contextRows } = await supabase
    .from("daily_context")
    .select("*")
    .eq("subject_id", subject.id)
    .order("on_date", { ascending: true });

  const mealRows = (meals as MealWithTiming[] | null) ?? [];
  const episodeRows = (episodes as EpisodeWithTiming[] | null) ?? [];
  const mealIds = mealRows.map((m) => m.id);

  const { data: links } = mealIds.length
    ? await supabase.from("meal_ingredients").select("meal_id, ingredients(name)").in("meal_id", mealIds)
    : { data: [] as IngredientLink[] };

  const ingredientsByMeal = new Map<string, string[]>();
  for (const link of (links as IngredientLink[] | null) ?? []) {
    if (!link.ingredients?.name) continue;
    const list = ingredientsByMeal.get(link.meal_id) ?? [];
    list.push(link.ingredients.name);
    ingredientsByMeal.set(link.meal_id, list);
  }

  const rows: Row[] = [
    ...mealRows.map(
      (m): Row => ({
        at: m.eaten_at,
        type: KIND_LABEL[m.kind],
        details: (ingredientsByMeal.get(m.id) ?? []).join("; "),
        severity: null,
        portionSize: m.portion_size,
        notes: m.notes,
        minutesSincePrevious: m.minutes_since_previous_meal,
        minutesSinceLastMeal: null,
        vitals: null,
        context: null,
      }),
    ),
    ...episodeRows.map(
      (e): Row => ({
        at: e.started_at,
        type: "Symptom episode",
        details: e.symptoms.join("; "),
        severity: e.severity,
        portionSize: null,
        notes: e.notes,
        minutesSincePrevious: e.minutes_since_previous_episode,
        minutesSinceLastMeal: e.minutes_since_last_meal,
        vitals: describeVitals(e, glucoseUnit),
        context: null,
      }),
    ),
    ...((contextRows as DailyContext[] | null) ?? []).map(
      (c): Row => ({
        // Midday local, so a whole-day row sorts among that day's entries
        // rather than ahead of breakfast as though it were an event at 00:00.
        at: `${c.on_date}T12:00:00.000Z`,
        type: "Daily context",
        details: "",
        severity: null,
        portionSize: null,
        notes: c.notes,
        minutesSincePrevious: null,
        minutesSinceLastMeal: null,
        vitals: null,
        context: describeContext(c),
      }),
    ),
  ].sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());

  const csv = toCsv(
    [
      "Date",
      "Time",
      "Type",
      "Details",
      "Severity (1-10)",
      "Portion size",
      "Notes",
      "Minutes since previous same-type entry",
      "Minutes since last meal",
      `Readings at onset (glucose in ${glucoseUnitLabel(glucoseUnit)})`,
      "Daily context",
    ],
    rows.map((r) => [
      formatCsvDate(r.at, timeZone),
      formatCsvTime(r.at, timeZone),
      r.type,
      r.details,
      r.severity,
      r.portionSize,
      r.notes,
      r.minutesSincePrevious,
      r.minutesSinceLastMeal,
      r.vitals,
      r.context,
    ]),
  );

  // UTF-8 BOM so Excel on Windows renders accented characters correctly
  // instead of guessing the wrong codepage.
  return new NextResponse("\uFEFF" + csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="food-symptom-log-${formatCsvDate(new Date().toISOString(), timeZone)}.csv"`,
    },
  });
}
