import type { GlucoseUnit } from "@/lib/supabase/schema.types";

/**
 * Blood glucose unit conversion, at the UI boundary only.
 *
 * Storage is always mmol/L. The alternative -- a value column plus a unit
 * column -- means every comparison has to normalise first, and the one place
 * that forgets compares 5.5 against 99 and reports something dramatic.
 *
 * 18.0182 is the conventional factor (molar mass of glucose, 180.156 g/mol,
 * over 10). Clinical material rounds it to 18, which is close enough that the
 * difference never shows at one decimal place.
 */
const MG_DL_PER_MMOL_L = 18.0182;

export function toDisplayGlucose(mmolL: number, unit: GlucoseUnit): number {
  if (unit === "mg_dl") return Math.round(mmolL * MG_DL_PER_MMOL_L);
  return Math.round(mmolL * 10) / 10;
}

export function fromDisplayGlucose(value: number, unit: GlucoseUnit): number {
  if (unit === "mg_dl") return Math.round((value / MG_DL_PER_MMOL_L) * 10) / 10;
  return Math.round(value * 10) / 10;
}

export function glucoseUnitLabel(unit: GlucoseUnit): string {
  return unit === "mg_dl" ? "mg/dL" : "mmol/L";
}

/**
 * A plausible reading in the given unit.
 *
 * Deliberately wide. This is a typo guard, not a clinical judgement -- the
 * point is to catch a decimal point in the wrong place, not to tell someone
 * their reading is impossible when it is merely alarming.
 */
export function glucoseRange(unit: GlucoseUnit): { min: number; max: number; step: number } {
  return unit === "mg_dl"
    ? { min: 20, max: 900, step: 1 }
    : { min: 1, max: 50, step: 0.1 };
}
