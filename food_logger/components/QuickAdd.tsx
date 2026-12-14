"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { saveMeal, undoMeal } from "@/app/log/actions";
import { DRINK_PRESETS } from "@/lib/drinks";
import { formatGap } from "@/lib/time";
import { useMounted } from "@/lib/useMounted";

/**
 * One-tap drink logging.
 *
 * Deliberately saves immediately rather than opening the meal form for
 * confirmation. That is not a departure from the confirm-before-save rule the
 * ingredient chips enforce -- that rule exists because a model's guess must
 * never be stored as though it were observed. Tapping "Coffee" is an
 * observation, stated by the person who drank it, so there is nothing to
 * confirm and a confirmation step would only be a second tap standing between
 * a habit and the record of it.
 *
 * The time is now. Someone logging a coffee retrospectively can edit it from
 * history; making everyone set a time first would defeat the point.
 */
export function QuickAdd() {
  const router = useRouter();
  const [busyLabel, setBusyLabel] = useState<string | null>(null);
  const [justAdded, setJustAdded] = useState<{ label: string; mealId: string } | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function add(label: string, ingredients: string[]) {
    setBusyLabel(label);
    setMessage(null);

    const result = await saveMeal({
      eatenAt: new Date().toISOString(),
      kind: "drink",
      ingredients: ingredients.map((name) => ({
        name,
        source: "manual" as const,
        confidence: null,
        quantityNote: null,
      })),
      portionSize: null,
      notes: null,
      extraction: null,
    });

    setBusyLabel(null);

    if (!result.ok || !result.mealId) {
      setMessage(result.error ?? `Could not log that ${label.toLowerCase()}.`);
      return;
    }

    // Stays on the page rather than navigating to History the way saving a meal
    // does: the whole value here is that logging a drink costs one tap and does
    // not interrupt whatever the person was doing.
    //
    // But that difference is exactly what made this feel broken -- a meal
    // visibly goes somewhere and a drink appeared to do nothing. So the
    // confirmation below has to be unmistakable, and has to say where the entry
    // went.
    setJustAdded({ label, mealId: result.mealId });
    router.refresh();
  }

  async function undo() {
    if (!justAdded) return;
    const target = justAdded;
    setJustAdded(null);
    const result = await undoMeal({ mealId: target.mealId });
    if (!result.ok) {
      setMessage(result.error ?? "Could not undo that.");
      return;
    }
    router.refresh();
  }

  return (
    <section>
      <h2 className="mb-2 text-sm font-medium text-ink">Just a drink?</h2>

      <div className="flex flex-wrap gap-2">
        {DRINK_PRESETS.map((preset) => (
          <button
            key={preset.label}
            type="button"
            disabled={busyLabel !== null}
            onClick={() => add(preset.label, preset.ingredients)}
            className="rounded-full border border-ink/15 bg-white px-3.5 py-2 text-sm text-ink disabled:opacity-40"
          >
            {busyLabel === preset.label ? "Saving…" : preset.label}
          </button>
        ))}
      </div>

      {justAdded && (
        <div
          role="status"
          className="mt-3 rounded-xl border border-ink bg-ink px-4 py-3 text-cream"
        >
          <p className="text-sm font-medium">{justAdded.label} logged, just now.</p>
          <div className="mt-2 flex gap-4 text-xs">
            <Link href="/history" className="font-medium underline">
              See it in History
            </Link>
            {/* One tap wrote a row with no confirmation step, so one tap has to
                be able to take it back. */}
            <button type="button" onClick={() => void undo()} className="font-medium underline">
              Undo
            </button>
            <button
              type="button"
              onClick={() => setJustAdded(null)}
              className="ml-auto opacity-70"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {message && (
        <p role="alert" className="mt-3 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {message}
        </p>
      )}
    </section>
  );
}

/**
 * Re-log something already eaten before, in one tap.
 *
 * Most people cycle through the same twenty meals, so this is the largest
 * available reduction in effort for the commonest case. Unlike the drink
 * presets this opens the meal form prefilled rather than saving outright --
 * a repeat meal usually needs a small correction, and a wrong ingredient list
 * saved silently is worse than one tap more.
 */
export function RepeatMeals({
  templates,
  onPick,
}: {
  templates: Array<{ names: string[]; timesLogged: number; lastEatenAt: string }>;
  onPick: (names: string[]) => void;
}) {
  // "last 3h ago" is computed from Date.now(), which differs between the server
  // render and the browser. Held back until mounted rather than guessed.
  const mounted = useMounted();

  if (templates.length === 0) return null;

  return (
    <section>
      <h2 className="mb-2 text-sm font-medium text-ink">Had this before</h2>
      <ul className="space-y-2">
        {templates.map((t) => (
          <li key={t.names.join("|")}>
            <button
              type="button"
              onClick={() => onPick(t.names)}
              className="w-full rounded-xl border border-ink/15 bg-white px-4 py-3 text-left"
            >
              <span className="block truncate text-sm text-ink">{t.names.join(", ")}</span>
              <span className="mt-0.5 block text-xs text-ink/50">
                {t.timesLogged}×
                {mounted && (
                  <>
                    {" · last "}
                    {formatGap(
                      Math.round((Date.now() - new Date(t.lastEatenAt).getTime()) / 60000),
                    )}
                    {" ago"}
                  </>
                )}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
