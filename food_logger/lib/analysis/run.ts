import type { FoodlogClient } from "@/lib/supabase/server";
import { analyseDiary } from "@/lib/openrouter";
import { analysisVerdict, buildDataset } from "./dataset";

export interface RunOutcome {
  subjectId: string;
  ran: boolean;
  reason?: string;
  runId?: string;
}

/**
 * Analyse one subject's diary, if it is due and anything has changed.
 *
 * Shared by the scheduler and the "run now" button so that both obey the same
 * gates. A manual run may skip the fortnightly wait -- somebody looking at the
 * screen has a reason -- but never the minimum-data gate, because a report
 * built on four meals would be fiction with a confident tone.
 *
 * Takes a service-role client: it is called from a cron request that has no
 * signed-in user for RLS to scope to, and it writes an analysis_runs row, which
 * has no client insert policy on purpose.
 */
export async function runAnalysisForSubject(
  admin: FoodlogClient,
  subject: { id: string; display_name: string; timezone: string },
  options: { ignoreSchedule?: boolean; requestedBy?: string | null } = {},
): Promise<RunOutcome> {
  const { data: lastRunRow } = await admin
    .from("analysis_runs")
    .select("created_at, latest_entry_at")
    .eq("subject_id", subject.id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const lastRun = (lastRunRow as { created_at: string; latest_entry_at: string | null } | null) ?? null;

  const dataset = await buildDataset(admin, subject.id, subject.display_name, subject.timezone);

  const verdict = analysisVerdict(dataset, options.ignoreSchedule ? null : lastRun);
  if (!verdict.run) {
    return { subjectId: subject.id, ran: false, reason: verdict.reason };
  }

  // A manual re-run with nothing new is allowed but pointless, and it costs
  // money. Say so rather than silently producing the same report again.
  if (
    options.ignoreSchedule &&
    lastRun?.latest_entry_at &&
    dataset.latestEntryAt &&
    dataset.latestEntryAt <= lastRun.latest_entry_at
  ) {
    return {
      subjectId: subject.id,
      ran: false,
      reason: "Nothing new logged since the last analysis.",
    };
  }

  const { analysis, model } = await analyseDiary(dataset);

  const { data: inserted, error } = await admin
    .from("analysis_runs")
    .insert({
      subject_id: subject.id,
      requested_by: options.requestedBy ?? null,
      model,
      latest_entry_at: dataset.latestEntryAt,
      meals_considered: dataset.mealCount,
      episodes_considered: dataset.episodeCount,
      days_covered: dataset.daysCovered,
      summary: analysis.summary,
      findings: {
        candidates: analysis.candidates,
        ruled_out: analysis.ruled_out,
        confounders: analysis.confounders,
        questions_for_doctor: analysis.questions_for_doctor,
        caveats: analysis.caveats,
      },
      sources: analysis.sources,
    })
    .select("id")
    .single();

  if (error) {
    return { subjectId: subject.id, ran: false, reason: error.message };
  }

  return { subjectId: subject.id, ran: true, runId: inserted.id as string };
}
