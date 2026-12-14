"use client";

import { useState } from "react";
import { flagFor, type IngredientFlag, type PersonalHistory } from "@/lib/ingredients/flags";
import { EVIDENCE_LABEL } from "@/lib/ingredients/concerns";
import type { IngredientSource } from "@/lib/supabase/schema.types";

export interface ChipIngredient {
  name: string;
  source: IngredientSource;
  confidence: number | null;
  quantityNote: string | null;
}

/**
 * Editable review of the ingredient list.
 *
 * The model's output is always shown here for confirmation and never written
 * straight to the database. An unreviewed extraction is worse than no
 * extraction, because it looks like data: this diary is meant to be handed to a
 * doctor, and a hallucinated ingredient is indistinguishable from an observed
 * one once it is stored.
 */
export function IngredientChips({
  ingredients,
  onChange,
  history = {},
}: {
  ingredients: ChipIngredient[];
  onChange: (next: ChipIngredient[]) => void;
  /**
   * This subject's own eating history, for the red flag. Empty by default so
   * the component still works anywhere it is rendered without it.
   */
  history?: Record<string, PersonalHistory>;
}) {
  // Which chip's explanation is open. A colour on its own is an accusation
  // without evidence, so every flag can be tapped to see what is behind it.
  const [explaining, setExplaining] = useState<number | null>(null);
  const [draft, setDraft] = useState("");

  function add() {
    const name = draft.trim();
    if (!name) return;
    onChange([...ingredients, { name, source: "manual", confidence: null, quantityNote: null }]);
    setDraft("");
  }

  function remove(index: number) {
    onChange(ingredients.filter((_, i) => i !== index));
  }

  const flags: Array<IngredientFlag | null> = ingredients.map((i) => flagFor(i.name, history));
  const anyFlagged = flags.some(Boolean);
  const openFlag = explaining === null ? null : flags[explaining];
  const explained =
    openFlag && explaining !== null && ingredients[explaining]
      ? { name: ingredients[explaining].name, flag: openFlag }
      : null;

  return (
    <div>
      <div className="flex flex-wrap gap-2">
        {ingredients.map((ingredient, index) => {
          // Anything the model was unsure about is visually distinct, so a
          // guess is never mistaken for an observation at a glance.
          const uncertain =
            ingredient.source === "ai" &&
            ingredient.confidence !== null &&
            ingredient.confidence < 0.6;

          const flag = flags[index];

          return (
            <span
              key={`${ingredient.name}-${index}`}
              className={[
                "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm",
                flag?.level === "red"
                  ? "border-red-400 bg-red-50 text-red-900"
                  : flag?.level === "orange"
                    ? "border-orange-400 bg-orange-50 text-orange-900"
                    : uncertain
                      ? "border-dashed border-amber-400 bg-amber-50 text-amber-900"
                      : "border-ink/15 bg-white text-ink",
              ].join(" ")}
            >
              {/* The confidence number is deliberately not shown. It read as
                  false precision on a screen whose only useful action is "is
                  this right, yes or no", and 62% versus 71% changes nothing
                  about that. The value is still stored on every row, because
                  the analysis later does need to know how much to trust an
                  ingredient nobody corrected -- the dashed amber styling above
                  carries the same warning without the spurious digits. */}
              <span>{ingredient.name}</span>

              {flag && (
                <button
                  type="button"
                  onClick={() => setExplaining(explaining === index ? null : index)}
                  aria-label={`Why ${ingredient.name} is flagged`}
                  aria-expanded={explaining === index}
                  className="grid h-5 w-5 place-items-center rounded-full border border-current text-[11px] font-semibold leading-none"
                >
                  ?
                </button>
              )}

              <button
                type="button"
                onClick={() => remove(index)}
                aria-label={`Remove ${ingredient.name}`}
                className="-mr-1 ml-0.5 grid h-6 w-6 place-items-center rounded-full text-base leading-none opacity-50 hover:opacity-100"
              >
                ×
              </button>
            </span>
          );
        })}

        {ingredients.length === 0 && (
          <p className="text-sm text-ink/50">No ingredients yet — add them below.</p>
        )}
      </div>

      <div className="mt-3 flex gap-2">
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
          placeholder="Add an ingredient"
          aria-label="Add an ingredient"
          className="min-w-0 flex-1 rounded-xl border border-ink/15 bg-white px-4 py-3 text-base outline-none focus:border-ink/40"
        />
        <button
          type="button"
          onClick={add}
          disabled={draft.trim() === ""}
          className="rounded-xl border border-ink/15 bg-white px-4 py-3 text-base font-medium disabled:opacity-40"
        >
          Add
        </button>
      </div>

      {explained && (
        <div
          className={[
            "mt-3 rounded-xl border px-4 py-3",
            explained.flag.level === "red"
              ? "border-red-200 bg-red-50"
              : "border-orange-200 bg-orange-50",
          ].join(" ")}
        >
          <p
            className={[
              "text-sm font-medium",
              explained.flag.level === "red" ? "text-red-900" : "text-orange-900",
            ].join(" ")}
          >
            {explained.name} — {explained.flag.label}
          </p>
          <p
            className={[
              "mt-1 text-xs leading-relaxed",
              explained.flag.level === "red" ? "text-red-900/80" : "text-orange-900/80",
            ].join(" ")}
          >
            {explained.flag.detail}
          </p>

          {explained.flag.concern && (
            <p className="mt-2 text-xs text-ink/50">
              {EVIDENCE_LABEL[explained.flag.concern.strength]} ·{" "}
              {explained.flag.concern.source}
            </p>
          )}

          {explained.flag.level === "red" && (
            <p className="mt-2 text-xs text-ink/50">
              This is a coincidence in time, not a cause. Something eaten at most meals will
              come before most episodes without being responsible for any of them.
            </p>
          )}
        </div>
      )}

      {(ingredients.some((i) => i.source === "ai") || anyFlagged) && (
        <div className="mt-2 space-y-1 text-xs text-ink/50">
          {ingredients.some((i) => i.source === "ai") && (
            <p>Dashed chips are ones the AI wasn&apos;t confident about. Check them before saving.</p>
          )}
          {anyFlagged && (
            <p>
              <span className="font-medium text-red-800">Red</span> means it has come before an
              episode of yours before;{" "}
              <span className="font-medium text-orange-800">orange</span> means there is
              published research worth knowing about. Tap <strong>?</strong> on a chip for the
              detail. Neither means you should avoid it.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
