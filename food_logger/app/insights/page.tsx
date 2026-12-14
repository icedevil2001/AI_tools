import Link from "next/link";
import { NavBar } from "@/components/NavBar";
import { NoSubject, SubjectBanner } from "@/components/SubjectBanner";
import { AnalysisReport } from "@/components/AnalysisReport";
import { createClient } from "@/lib/supabase/server";
import { getActiveSubject } from "@/lib/subjects/active";
import { getIngredientHistory } from "@/lib/ingredients/flags";
import {
  ANALYSIS_INTERVAL_DAYS,
  ANALYSIS_MIN_EPISODES,
  ANALYSIS_MIN_MEALS,
} from "@/lib/analysis/dataset";

export const dynamic = "force-dynamic";

export interface AnalysisRunRow {
  id: string;
  model: string;
  meals_considered: number;
  episodes_considered: number;
  days_covered: number;
  summary: string;
  findings: {
    candidates?: Array<{
      name: string;
      exposures: number;
      followed_by_episode: number;
      reasoning: string;
    }>;
    ruled_out?: Array<{ name: string; exposures: number; reasoning: string }>;
    confounders?: string[];
    questions_for_doctor?: string[];
    caveats?: string[];
  };
  sources: string[];
  created_at: string;
}

export default async function InsightsPage() {
  const supabase = await createClient();
  const subject = await getActiveSubject(supabase);

  if (!subject) {
    return (
      <main className="mx-auto w-full max-w-md px-5 pb-28 pt-8">
        <h1 className="text-xl font-semibold text-ink">Patterns</h1>
        <NoSubject />
        <NavBar />
      </main>
    );
  }

  // Runs are kept rather than replaced, so an earlier conclusion can be read
  // next to a later one. Conclusions genuinely do change as the diary fills up,
  // and hiding that would misrepresent how much any single report is worth.
  const { data: runs } = await supabase
    .from("analysis_runs")
    .select("*")
    .eq("subject_id", subject.id)
    .order("created_at", { ascending: false })
    .limit(10);

  const [{ count: mealCount }, { count: episodeCount }] = await Promise.all([
    supabase
      .from("meals")
      .select("*", { count: "exact", head: true })
      .eq("subject_id", subject.id),
    supabase
      .from("episodes")
      .select("*", { count: "exact", head: true })
      .eq("subject_id", subject.id),
  ]);

  // The same map the logging screen uses, so a name is coloured identically
  // wherever it appears. A colour that means one thing on one screen and
  // something else on another is worse than no colour.
  const ingredientHistory = await getIngredientHistory(supabase, subject.id);

  const history = (runs as AnalysisRunRow[] | null) ?? [];
  const enoughData =
    (mealCount ?? 0) >= ANALYSIS_MIN_MEALS && (episodeCount ?? 0) >= ANALYSIS_MIN_EPISODES;

  return (
    <main className="mx-auto w-full max-w-md px-5 pb-28 pt-8">
      <h1 className="text-xl font-semibold text-ink">Patterns</h1>
      <p className="mt-1 text-sm text-ink/60">
        Reviewed automatically every {ANALYSIS_INTERVAL_DAYS} days, and only when there is
        something new to look at.
      </p>

      <SubjectBanner subject={subject} />

      <div className="mt-6">
        <AnalysisReport
          runs={history}
          canRun={subject.canEdit}
          enoughData={enoughData}
          mealCount={mealCount ?? 0}
          episodeCount={episodeCount ?? 0}
          timeZone={subject.timezone}
          ingredientHistory={ingredientHistory}
        />
      </div>

      <p className="mt-10 text-xs leading-relaxed text-ink/50">
        This is a reading of your own diary, not a diagnosis. Everything here is a
        relationship in time — foods that happened to come before symptoms — which is not the
        same as a cause. Take it to a doctor as a starting point for questions, not as an
        answer.{" "}
        <Link href="/checkin" className="underline">
          Filling in the daily check-in
        </Link>{" "}
        is what lets it tell food apart from sleep, stress and everything else.
      </p>

      <NavBar />
    </main>
  );
}
