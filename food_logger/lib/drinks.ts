import type { EntryKind } from "@/lib/supabase/schema.types";

/**
 * One-tap presets for the things people drink without thinking of it as
 * "logging a meal".
 *
 * These matter more than their simplicity suggests. Caffeine and alcohol are
 * among the more plausible explanations for post-meal brain fog, and both are
 * routinely consumed several times a day -- so if recording one costs as many
 * taps as a roast dinner, they simply go unrecorded and the analysis loses the
 * variable most likely to be doing the work.
 *
 * The ingredient names are deliberately the plain everyday word. They run
 * through the same `normalizeIngredient` as everything else, so "Coffee" here
 * and "coffee" typed into a meal converge on one dictionary row and correlate.
 */
export interface DrinkPreset {
  /** Shown on the button. */
  label: string;
  kind: EntryKind;
  /** Resolved through the ingredient dictionary exactly like typed entries. */
  ingredients: string[];
}

export const DRINK_PRESETS: DrinkPreset[] = [
  { label: "Coffee", kind: "drink", ingredients: ["coffee"] },
  { label: "Tea", kind: "drink", ingredients: ["tea"] },
  { label: "Water", kind: "drink", ingredients: ["water"] },
  { label: "Milk", kind: "drink", ingredients: ["milk"] },
  { label: "Juice", kind: "drink", ingredients: ["fruit juice"] },
  { label: "Soft drink", kind: "drink", ingredients: ["soft drink"] },
  { label: "Beer", kind: "drink", ingredients: ["beer"] },
  { label: "Wine", kind: "drink", ingredients: ["wine"] },
];

export const KIND_LABEL: Record<EntryKind, string> = {
  meal: "Meal",
  drink: "Drink",
  snack: "Snack",
  supplement: "Supplement",
};
