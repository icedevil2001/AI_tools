"use client";

import { useState } from "react";
import type { ChipIngredient } from "./IngredientChips";

/**
 * Find a packaged food's real ingredients by name.
 *
 * A photograph of a plate cannot see an emulsifier, a preservative or a
 * colouring, and those are exactly the things nobody thinks to type. Two routes
 * cover it now: photographing the packet (the single camera button works out
 * for itself whether it is looking at a plate or a label), and naming the
 * product here.
 *
 * Barcode scanning used to sit here and has been removed. It never once
 * successfully decoded a barcode in real use: iOS Safari has no BarcodeDetector,
 * so it fell back to a JS decoder that needed good focus and steady hands on a
 * small curved label, and the whole path only worked over https to begin with.
 * Naming the product reaches the same answer -- the published ingredients list --
 * without depending on the camera at all, and it also works for food that has no
 * barcode in front of you, which was most of the real cases.
 */
export function PackagedFood({
  onIngredients,
}: {
  onIngredients: (ingredients: ChipIngredient[], note: string | null) => void;
}) {
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [sources, setSources] = useState<string[]>([]);

  async function search() {
    const value = query.trim();
    if (value.length < 2) return;

    setBusy(true);
    setMessage(null);
    setSources([]);

    try {
      const res = await fetch("/api/search-product", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: value }),
      });
      const body = await res.json();

      if (!res.ok || !body.found) {
        setMessage(body.error ?? "Couldn't find that one.");
        return;
      }

      // Shown so the claim is checkable. A list attributed to nothing is
      // indistinguishable from one the model invented, and this is the one
      // input path where the ingredients were never in front of the person.
      setSources((body.sources ?? []) as string[]);

      onIngredients(
        (body.ingredients as Array<{ name: string; confidence: number }>).map((i) => ({
          name: i.name,
          source: "ai" as const,
          confidence: i.confidence,
          quantityNote: null,
        })),
        body.productName ?? value,
      );
      setQuery("");
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section>
      <h2 className="mb-2 text-sm font-medium text-ink">Something out of a packet?</h2>

      <div className="flex gap-2">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void search();
            }
          }}
          placeholder="Name the product"
          aria-label="Search for a product by name"
          className="min-w-0 flex-1 rounded-xl border border-ink/15 bg-white px-4 py-3 text-base outline-none focus:border-ink/40"
        />
        <button
          type="button"
          disabled={busy || query.trim().length < 2}
          onClick={() => void search()}
          className="rounded-xl border border-ink/15 bg-white px-4 py-3 text-base font-medium disabled:opacity-40"
        >
          {busy ? "Searching…" : "Search"}
        </button>
      </div>
      <p className="mt-2 text-xs text-ink/50">
        e.g. &ldquo;Heinz cream of tomato soup&rdquo; — looks up the published ingredients
        online. Or just photograph the packet above.
      </p>

      {sources.length > 0 && (
        <div className="mt-3 rounded-xl bg-white px-4 py-3">
          <p className="text-xs font-medium text-ink/60">Found on</p>
          <ul className="mt-1 space-y-0.5">
            {sources.map((url) => (
              <li key={url} className="truncate text-xs text-ink/50">
                {url}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-ink/50">
            Check these look like the right product before saving — recipes change.
          </p>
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
