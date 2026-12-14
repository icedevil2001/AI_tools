"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { saveMeal, setMealPhoto } from "@/app/log/actions";
import { prepareImage } from "@/lib/image";
import { createClient } from "@/lib/supabase/client";
import { IngredientChips, type ChipIngredient } from "./IngredientChips";
import { PackagedFood } from "./PackagedFood";
import { VoiceLog } from "./VoiceLog";
import { RepeatMeals } from "./QuickAdd";
import type { MealTemplate } from "@/lib/meals/templates";
import type { PersonalHistory } from "@/lib/ingredients/flags";
import { formatGap, toLocalInputValue, fromLocalInputValue } from "@/lib/time";

type Phase = "idle" | "analyzing" | "saving";

export function MealForm({
  minutesSinceLastMeal,
  templates,
  history,
}: {
  minutesSinceLastMeal: number | null;
  templates: MealTemplate[];
  /** This subject's own eating history, for flagging chips before saving. */
  history: Record<string, PersonalHistory>;
}) {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [phase, setPhase] = useState<Phase>("idle");
  const [ingredients, setIngredients] = useState<ChipIngredient[]>([]);
  const [eatenAt, setEatenAt] = useState(() => toLocalInputValue(new Date()));
  const [portionSize, setPortionSize] = useState("");
  const [notes, setNotes] = useState("");
  const [preview, setPreview] = useState<string | null>(null);
  const [photoBlob, setPhotoBlob] = useState<Blob | null>(null);
  const [extraction, setExtraction] = useState<{ model: string; raw: unknown } | null>(null);
  // Set when the photo turned out to be packaging rather than a plate, so the
  // printed list can be shown next to the chips it was split into.
  const [labelText, setLabelText] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function handleFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setMessage(null);
    setPhase("analyzing");

    try {
      const prepared = await prepareImage(file);
      setPreview(prepared.dataUrl);
      setPhotoBlob(prepared.blob);

      const res = await fetch("/api/analyze-photo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ imageDataUrl: prepared.dataUrl }),
      });
      const body = await res.json();

      if (!res.ok) {
        // Degrade to manual entry. The photo is still kept and saved, so the
        // record is not lost just because the model was unavailable.
        setMessage(body.error ?? "Couldn't read that photo. Add the ingredients yourself.");
        return;
      }

      setExtraction({ model: body.model, raw: body.raw });
      setLabelText(body.isLabel ? (body.ingredientsText ?? null) : null);
      if (body.isLabel && body.productName) {
        setNotes((current) =>
          current.includes(body.productName) ? current : [current, body.productName].filter(Boolean).join(" · "),
        );
      }
      setIngredients(
        (body.ingredients as Array<{ name: string; confidence: number; quantity_note?: string | null }>).map(
          (i) => ({
            name: i.name,
            source: "ai" as const,
            confidence: i.confidence,
            quantityNote: i.quantity_note ?? null,
          }),
        ),
      );
      if (body.ingredients.length === 0) {
        setMessage(
          body.isLabel
            ? "Couldn't read the ingredients list in that photo. Try again, closer."
            : "The AI didn't find any food in that photo. Add the ingredients yourself.",
        );
      }
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setPhase("idle");
      // Allow re-picking the same file, which otherwise fires no change event.
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  /**
   * Merge ingredients from a barcode, a label photo or speech into the chips.
   *
   * Appends rather than replaces: one meal routinely involves more than one
   * packet, and a second scan that wiped the first would lose work silently.
   * Deduplicated by name so scanning the same thing twice is harmless.
   *
   * The product or transcript is appended to the notes rather than becoming an
   * ingredient -- "Sainsbury's tomato soup" is useful context for a person
   * reading the diary, but as an ingredient it would fragment the dictionary
   * that every future correlation depends on.
   */
  function addIngredients(incoming: ChipIngredient[], note: string | null) {
    setIngredients((current) => {
      const seen = new Set(current.map((i) => i.name.toLowerCase()));
      const added = incoming.filter((i) => {
        const key = i.name.toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      return [...current, ...added];
    });

    if (note) {
      setNotes((current) => (current.includes(note) ? current : [current, note].filter(Boolean).join(" · ")));
    }
    setMessage(null);
  }

  async function handleSave() {
    if (ingredients.length === 0) {
      setMessage("Add at least one ingredient before saving.");
      return;
    }
    setPhase("saving");
    setMessage(null);

    const result = await saveMeal({
      eatenAt: fromLocalInputValue(eatenAt),
      kind: "meal",
      portionSize: portionSize || null,
      notes: notes || null,
      ingredients: ingredients.map((i) => ({
        name: i.name,
        source: i.source,
        confidence: i.confidence,
        quantityNote: i.quantityNote,
      })),
      extraction,
    });

    if (!result.ok || !result.mealId || !result.subjectId) {
      setPhase("idle");
      setMessage(result.error ?? "Could not save that meal.");
      return;
    }

    // Upload the photo after the meal exists, because the object path contains
    // the meal id. A failed upload does not discard the meal -- the ingredients
    // are the data that matters; the photo is a convenience.
    //
    // The prefix is the subject id as the SERVER reported it, not something
    // re-derived here. Asking the browser again would reintroduce a race: if
    // someone switches subject in another tab between the save and this upload,
    // the photo lands under a prefix that has nothing to do with the meal row
    // it is about, and the storage policy then hides it from everyone.
    if (photoBlob) {
      try {
        const supabase = createClient();
        const path = `${result.subjectId}/${result.mealId}.jpg`;
        const { error } = await supabase.storage
          .from("meal-photos")
          .upload(path, photoBlob, { contentType: "image/jpeg", upsert: true });
        if (!error) await setMealPhoto({ mealId: result.mealId, photoPath: path });
      } catch {
        // Non-fatal, as above.
      }
    }

    router.push("/history");
    router.refresh();
  }

  const busy = phase !== "idle";

  return (
    <div className="space-y-6">
      {minutesSinceLastMeal !== null && (
        <p className="rounded-xl bg-white px-4 py-3 text-sm text-ink/70">
          It&apos;s been <span className="font-medium text-ink">{formatGap(minutesSinceLastMeal)}</span>{" "}
          since your last logged meal.
        </p>
      )}

      {/* Offered only before anything has been entered. Once there are chips on
          screen, a one-tap "replace everything with a previous meal" button is
          a way to lose work rather than save it. */}
      {ingredients.length === 0 && !preview && (
        <RepeatMeals
          templates={templates}
          onPick={(names) => {
            setIngredients(
              names.map((name) => ({
                name,
                source: "manual" as const,
                confidence: null,
                quantityNote: null,
              })),
            );
            setEatenAt(toLocalInputValue(new Date()));
            setMessage(null);
          }}
        />
      )}

      <div>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          onChange={handleFile}
          className="sr-only"
          id="meal-photo"
        />
        <label
          htmlFor="meal-photo"
          className="flex cursor-pointer items-center justify-center rounded-2xl border-2 border-dashed border-ink/20 bg-white px-4 py-8 text-center text-base font-medium text-ink/70"
        >
          {phase === "analyzing" ? "Reading the photo…" : preview ? "Retake photo" : "Take a photo"}
        </label>

        {preview && (
          // eslint-disable-next-line @next/next/no-img-element -- a local data URI, not a remote asset
          <img
            src={preview}
            alt="The meal being logged"
            className="mt-3 max-h-64 w-full rounded-2xl object-cover"
          />
        )}
        <p className="mt-2 text-center text-xs text-ink/50">
          The plate or the packet — it works out which. A photo is optional; you can log
          everything by hand.
        </p>

        {/* The printed list, shown beside the chips it was split into. Splitting
            a label is where this goes wrong, and the only way to notice is to
            see the source text and the result together. */}
        {labelText && (
          <div className="mt-3 rounded-xl bg-white px-4 py-3">
            <p className="text-xs font-medium text-ink/60">Printed on the packet</p>
            <p className="mt-1 text-xs leading-relaxed text-ink/70">{labelText}</p>
          </div>
        )}
      </div>

      <PackagedFood onIngredients={addIngredients} />

      <VoiceLog onResult={addIngredients} />

      <section>
        <h2 className="mb-2 text-sm font-medium text-ink">Ingredients</h2>
        <IngredientChips ingredients={ingredients} onChange={setIngredients} history={history} />
      </section>

      <div className="grid gap-4">
        <label className="block">
          <span className="text-sm font-medium text-ink">When</span>
          <input
            type="datetime-local"
            suppressHydrationWarning
            value={eatenAt}
            onChange={(e) => setEatenAt(e.target.value)}
            className="mt-1 w-full rounded-xl border border-ink/15 bg-white px-4 py-3 outline-none focus:border-ink/40"
          />
        </label>

        <label className="block">
          <span className="text-sm font-medium text-ink">Portion (optional)</span>
          <input
            value={portionSize}
            onChange={(e) => setPortionSize(e.target.value)}
            placeholder="e.g. large bowl, half a plate"
            className="mt-1 w-full rounded-xl border border-ink/15 bg-white px-4 py-3 outline-none focus:border-ink/40"
          />
        </label>

        <label className="block">
          <span className="text-sm font-medium text-ink">Notes (optional)</span>
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={3}
            placeholder="Anything worth remembering — where you ate, how hungry you were, how you felt."
            className="mt-1 w-full rounded-xl border border-ink/15 bg-white px-4 py-3 outline-none focus:border-ink/40"
          />
        </label>
      </div>

      {message && (
        <p role="alert" className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {message}
        </p>
      )}

      <button
        type="button"
        onClick={handleSave}
        disabled={busy || ingredients.length === 0}
        className="w-full rounded-xl bg-ink px-4 py-4 text-base font-medium text-cream disabled:opacity-40"
      >
        {phase === "saving" ? "Saving…" : "Save meal"}
      </button>
    </div>
  );
}
