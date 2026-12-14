import type { FoodlogClient } from "@/lib/supabase/server";
import { dayKey } from "@/lib/time";

/**
 * Assemble everything the analysis needs, with every number already computed.
 *
 * The division of labour here is the whole design. Postgres and this module do
 * the arithmetic -- how many times something was eaten, how often an episode
 * followed, how long the gaps were. The model does the part it is actually good
 * at: reading that arithmetic, saying what it might mean in plain English,
 * naming what would distinguish one explanation from another, and looking up
 * what an unfamiliar additive is.
 *
 * The alternative -- handing over raw rows and asking for analysis -- produces
 * confident counts that are wrong. In a diary destined for a doctor's desk, a
 * fluent wrong number is worse than no analysis at all, because it is
 * indistinguishable from a real one.
 */

export interface AnalysisDataset {
  subjectName: string;
  timezone: string;
  daysCovered: number;
  mealCount: number;
  episodeCount: number;
  latestEntryAt: string | null;
  /** Per ingredient: exposures and how many were followed by an episode. */
  ingredients: Array<{
    name: string;
    exposures: number;
    followedByEpisode: number;
  }>;
  episodes: Array<{
    startedAt: string;
    durationMinutes: number | null;
    symptoms: string[];
    severity: number | null;
    minutesSinceLastMeal: number | null;
    glucoseMmolL: number | null;
  }>;
  /** Non-food variables, which are what stop a food finding being confounded. */
  context: Array<{
    date: string;
    sleepHours: number | null;
    sleepQuality: number | null;
    stress: number | null;
    alcoholUnits: number | null;
    caffeineServings: number | null;
    unwell: boolean | null;
  }>;
  /** Days in the window with no meal logged at all. */
  daysWithNoMeals: number;
  contextDays: number;
}

interface HistoryRow {
  ingredient_id: string;
  exposures: number;
  followed_by_episode: number;
}

export async function buildDataset(
  supabase: FoodlogClient,
  subjectId: string,
  subjectName: string,
  timezone: string,
): Promise<AnalysisDataset> {
  const [{ data: meals }, { data: episodes }, { data: history }, { data: context }] =
    await Promise.all([
      supabase
        .from("meals")
        .select("id, eaten_at, created_at")
        .eq("subject_id", subjectId)
        .order("eaten_at", { ascending: true }),
      supabase
        .from("v_episodes")
        .select(
          "started_at, created_at, duration_minutes, symptoms, severity, minutes_since_last_meal, glucose_mmol_l",
        )
        .eq("subject_id", subjectId)
        .order("started_at", { ascending: true }),
      supabase
        .from("v_ingredient_history")
        .select("ingredient_id, exposures, followed_by_episode")
        .eq("subject_id", subjectId),
      supabase
        .from("daily_context")
        .select("on_date, sleep_hours, sleep_quality, stress, alcohol_units, caffeine_servings, unwell")
        .eq("subject_id", subjectId)
        .order("on_date", { ascending: true }),
    ]);

  const mealRows = (meals as Array<{ id: string; eaten_at: string; created_at: string }> | null) ?? [];
  const episodeRows =
    (episodes as Array<{
      started_at: string;
      created_at: string;
      duration_minutes: number | null;
      symptoms: string[];
      severity: number | null;
      minutes_since_last_meal: number | null;
      glucose_mmol_l: number | null;
    }> | null) ?? [];
  const historyRows = (history as HistoryRow[] | null) ?? [];
  const contextRows =
    (context as Array<{
      on_date: string;
      sleep_hours: number | null;
      sleep_quality: number | null;
      stress: number | null;
      alcohol_units: number | null;
      caffeine_servings: number | null;
      unwell: boolean | null;
    }> | null) ?? [];

  const nameById = new Map<string, string>();
  if (historyRows.length > 0) {
    const { data: names } = await supabase
      .from("ingredients")
      .select("id, name")
      .in(
        "id",
        historyRows.map((r) => r.ingredient_id),
      );
    for (const row of (names as Array<{ id: string; name: string }> | null) ?? []) {
      nameById.set(row.id, row.name);
    }
  }

  // Logging coverage, computed in the subject's own zone. It belongs in the
  // report because an unlogged meal is invisible from inside the data: it
  // silently stretches the gap after it, and no amount of analysis can detect
  // that it happened. Any conclusion has to be read next to how complete the
  // record is.
  const mealDays = new Set(mealRows.map((m) => dayKey(m.eaten_at, timezone)));
  const first = mealRows[0]?.eaten_at ?? episodeRows[0]?.started_at ?? null;
  const daysCovered = first
    ? Math.max(
        1,
        Math.round((Date.now() - new Date(first).getTime()) / 86_400_000),
      )
    : 0;

  const createdStamps = [
    ...mealRows.map((m) => m.created_at),
    ...episodeRows.map((e) => e.created_at),
  ].sort();

  return {
    subjectName,
    timezone,
    daysCovered,
    mealCount: mealRows.length,
    episodeCount: episodeRows.length,
    latestEntryAt: createdStamps.length > 0 ? createdStamps[createdStamps.length - 1] : null,
    ingredients: historyRows
      .map((r) => ({
        name: nameById.get(r.ingredient_id) ?? "",
        exposures: r.exposures,
        followedByEpisode: r.followed_by_episode,
      }))
      .filter((r) => r.name)
      .sort((a, b) => b.exposures - a.exposures),
    episodes: episodeRows.map((e) => ({
      startedAt: e.started_at,
      durationMinutes: e.duration_minutes,
      symptoms: e.symptoms ?? [],
      severity: e.severity,
      minutesSinceLastMeal: e.minutes_since_last_meal,
      glucoseMmolL: e.glucose_mmol_l,
    })),
    context: contextRows.map((c) => ({
      date: c.on_date,
      sleepHours: c.sleep_hours,
      sleepQuality: c.sleep_quality,
      stress: c.stress,
      alcoholUnits: c.alcohol_units,
      caffeineServings: c.caffeine_servings,
      unwell: c.unwell,
    })),
    daysWithNoMeals: Math.max(0, daysCovered - mealDays.size),
    contextDays: contextRows.length,
  };
}

/**
 * Whether an analysis is worth spending money on right now.
 *
 * Two gates, both deliberately cheap to evaluate before any model is called.
 */
export const ANALYSIS_INTERVAL_DAYS = 14;
/** Below this there is nothing to find, and a report would invent reassurance. */
export const ANALYSIS_MIN_MEALS = 10;
export const ANALYSIS_MIN_EPISODES = 2;

export function analysisVerdict(
  dataset: AnalysisDataset,
  lastRun: { created_at: string; latest_entry_at: string | null } | null,
): { run: true } | { run: false; reason: string } {
  if (dataset.mealCount < ANALYSIS_MIN_MEALS || dataset.episodeCount < ANALYSIS_MIN_EPISODES) {
    return {
      run: false,
      reason: `Not enough logged yet (${dataset.mealCount} meals, ${dataset.episodeCount} episodes; needs at least ${ANALYSIS_MIN_MEALS} and ${ANALYSIS_MIN_EPISODES}).`,
    };
  }

  if (!lastRun) return { run: true };

  const daysSince = (Date.now() - new Date(lastRun.created_at).getTime()) / 86_400_000;
  if (daysSince < ANALYSIS_INTERVAL_DAYS) {
    return {
      run: false,
      reason: `Last analysed ${Math.floor(daysSince)} days ago; runs every ${ANALYSIS_INTERVAL_DAYS}.`,
    };
  }

  // Compared on the newest entry rather than a row count: an equal number of
  // additions and deletions leaves the count identical while the diary has
  // changed completely.
  if (
    dataset.latestEntryAt &&
    lastRun.latest_entry_at &&
    dataset.latestEntryAt <= lastRun.latest_entry_at
  ) {
    return { run: false, reason: "Nothing new logged since the last analysis." };
  }

  return { run: true };
}
