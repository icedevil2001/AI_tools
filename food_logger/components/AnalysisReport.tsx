"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { runAnalysisNow } from "@/app/insights/actions";
import { formatDateTime } from "@/lib/time";
import { flagFor, type PersonalHistory } from "@/lib/ingredients/flags";
import { EVIDENCE_LABEL } from "@/lib/ingredients/concerns";
import type { AnalysisRunRow } from "@/app/insights/page";

/**
 * The fortnightly report.
 *
 * Laid out so the qualifications are as visible as the conclusions. Candidates
 * and ruled-out sit side by side deliberately: a list of suspects on its own
 * invites a family to start eliminating foods, and knowing what is *not*
 * implicated is what stops that.
 */
function FlaggedName({
  name,
  history,
}: {
  name: string;
  history: Record<string, PersonalHistory>;
}) {
  const flag = flagFor(name, history);
  if (!flag) return <>{name}</>;

  return (
    <span
      title={
        flag.concern
          ? `${flag.label} — ${flag.detail} (${EVIDENCE_LABEL[flag.concern.strength]})`
          : `${flag.label} — ${flag.detail}`
      }
      className={
        flag.level === "red"
          ? "underline decoration-red-400 decoration-2 underline-offset-4"
          : "underline decoration-orange-400 decoration-2 underline-offset-4"
      }
    >
      {name}
    </span>
  );
}

export function AnalysisReport({
  runs,
  canRun,
  enoughData,
  mealCount,
  episodeCount,
  timeZone,
  ingredientHistory,
}: {
  runs: AnalysisRunRow[];
  canRun: boolean;
  enoughData: boolean;
  mealCount: number;
  episodeCount: number;
  timeZone: string;
  ingredientHistory: Record<string, PersonalHistory>;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [showing, setShowing] = useState(0);

  const run = runs[showing];

  async function trigger() {
    setBusy(true);
    setMessage(null);
    const result = await runAnalysisNow();
    setBusy(false);
    if (!result.ok) {
      setMessage(result.error ?? "Couldn't run that now.");
      return;
    }
    setShowing(0);
    router.refresh();
  }

  return (
    <div className="space-y-6">
      {!enoughData && (
        <div className="rounded-2xl border border-dashed border-ink/20 p-6 text-center">
          <p className="text-sm text-ink/70">Not enough logged yet to say anything useful.</p>
          <p className="mt-2 text-xs leading-relaxed text-ink/50">
            {mealCount} meals and {episodeCount} episodes so far. A report built on less than
            a couple of weeks of logging would mostly be describing coincidence — so it waits.
          </p>
        </div>
      )}

      {enoughData && runs.length === 0 && (
        <div className="rounded-2xl border border-dashed border-ink/20 p-6 text-center">
          <p className="text-sm text-ink/70">Nothing analysed yet.</p>
          <p className="mt-2 text-xs text-ink/50">
            The next scheduled review will pick this up, or you can run it now.
          </p>
        </div>
      )}

      {canRun && (
        <button
          type="button"
          onClick={() => void trigger()}
          disabled={busy || !enoughData}
          className="w-full rounded-xl border border-ink/15 bg-white px-4 py-3 text-sm font-medium disabled:opacity-40"
        >
          {busy ? "Reading the diary…" : "Run the analysis now"}
        </button>
      )}

      {busy && (
        <p className="text-center text-xs text-ink/50">
          This takes a minute or two — it reads the whole diary and looks a few things up.
        </p>
      )}

      {message && (
        <p role="alert" className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {message}
        </p>
      )}

      {run && (
        <section className="rounded-2xl border border-ink/15 p-4">
          <h2 className="text-sm font-medium text-ink">What the colours mean</h2>
          <ul className="mt-2 space-y-2 text-xs leading-relaxed text-ink/70">
            <li className="flex gap-2">
              <span className="mt-0.5 h-3 w-3 shrink-0 rounded-full border border-red-400 bg-red-50" />
              <span>
                <span className="font-medium text-red-800">Red</span> — this person has eaten
                it before an episode more than once, and on at least half the times they ate
                it. Recalculated from the diary every time, so it changes as more is logged.
              </span>
            </li>
            <li className="flex gap-2">
              <span className="mt-0.5 h-3 w-3 shrink-0 rounded-full border border-orange-400 bg-orange-50" />
              <span>
                <span className="font-medium text-orange-800">Orange</span> — published
                research worth knowing about, the same for everybody. Colourings that carry a
                legal warning, sulphites, high-histamine foods, caffeine, alcohol and so on.
              </span>
            </li>
          </ul>
          <p className="mt-2 text-xs text-ink/50">
            Neither colour means avoid it. Red is a coincidence in time, not a cause — and
            something eaten at nearly every meal will come before nearly every episode.
          </p>
        </section>
      )}

      {runs.length > 1 && (
        <label className="block">
          <span className="text-sm font-medium text-ink">Report</span>
          <select
            value={showing}
            onChange={(e) => setShowing(Number(e.target.value))}
            className="mt-1 w-full rounded-xl border border-ink/15 bg-white px-4 py-3 outline-none focus:border-ink/40"
          >
            {runs.map((r, i) => (
              <option key={r.id} value={i}>
                {formatDateTime(r.created_at, timeZone)}
                {i === 0 ? " (latest)" : ""}
              </option>
            ))}
          </select>
        </label>
      )}

      {run && (
        <article className="space-y-5">
          <header className="rounded-2xl bg-white p-4">
            <p className="text-xs text-ink/50">
              {formatDateTime(run.created_at, timeZone)} · {run.meals_considered} meals ·{" "}
              {run.episodes_considered} episodes · {run.days_covered} days
            </p>
            {run.summary.split("\n").filter(Boolean).map((para, i) => (
              <p key={i} className="mt-3 text-sm leading-relaxed text-ink/80">
                {para}
              </p>
            ))}
          </header>

          {(run.findings.candidates?.length ?? 0) > 0 && (
            <section>
              <h2 className="mb-2 text-sm font-medium text-ink">Worth looking at</h2>
              <ul className="space-y-2">
                {run.findings.candidates!.map((c) => (
                  <li key={c.name} className="rounded-2xl border border-amber-200 bg-amber-50 p-4">
                    <p className="text-sm font-medium text-amber-950">
                      <FlaggedName name={c.name} history={ingredientHistory} />
                    </p>
                    {/* Numerator and denominator together, always. "3 times"
                        invites a conclusion that "3 of 11 times" does not. */}
                    <p className="mt-0.5 text-xs tabular-nums text-amber-900/70">
                      eaten {c.exposures}×, an episode followed {c.followed_by_episode}×
                    </p>
                    <p className="mt-1.5 text-sm text-amber-900/90">{c.reasoning}</p>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {(run.findings.ruled_out?.length ?? 0) > 0 && (
            <section>
              <h2 className="mb-2 text-sm font-medium text-ink">Looks unlikely</h2>
              <p className="mb-2 text-xs text-ink/50">
                Eaten often, with little or nothing following. Worth as much as the list above —
                it shrinks what would have to be given up.
              </p>
              <ul className="space-y-2">
                {run.findings.ruled_out!.map((r) => (
                  <li key={r.name} className="rounded-2xl bg-white p-4">
                    <p className="text-sm font-medium text-ink">
                      <FlaggedName name={r.name} history={ingredientHistory} />
                    </p>
                    <p className="mt-0.5 text-xs tabular-nums text-ink/50">
                      eaten {r.exposures}×
                    </p>
                    <p className="mt-1.5 text-sm text-ink/70">{r.reasoning}</p>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {(run.findings.confounders?.length ?? 0) > 0 && (
            <section>
              <h2 className="mb-2 text-sm font-medium text-ink">Other explanations</h2>
              <ul className="space-y-1.5 rounded-2xl bg-white p-4">
                {run.findings.confounders!.map((c, i) => (
                  <li key={i} className="text-sm text-ink/70">
                    {c}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {(run.findings.questions_for_doctor?.length ?? 0) > 0 && (
            <section>
              <h2 className="mb-2 text-sm font-medium text-ink">Questions for the doctor</h2>
              <ul className="space-y-1.5 rounded-2xl bg-white p-4">
                {run.findings.questions_for_doctor!.map((q, i) => (
                  <li key={i} className="text-sm text-ink/80">
                    {q}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {(run.findings.caveats?.length ?? 0) > 0 && (
            <section>
              <h2 className="mb-2 text-sm font-medium text-ink">What this can&apos;t tell you</h2>
              <ul className="space-y-1.5 rounded-2xl border border-ink/15 p-4">
                {run.findings.caveats!.map((c, i) => (
                  <li key={i} className="text-sm text-ink/60">
                    {c}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {run.sources.length > 0 && (
            <section>
              <h2 className="mb-2 text-sm font-medium text-ink">Looked up</h2>
              <ul className="space-y-0.5 rounded-2xl bg-white p-4">
                {run.sources.map((url) => (
                  <li key={url} className="truncate text-xs text-ink/50">
                    {url}
                  </li>
                ))}
              </ul>
            </section>
          )}

          <p className="text-xs text-ink/40">Written by {run.model}.</p>
        </article>
      )}
    </div>
  );
}
