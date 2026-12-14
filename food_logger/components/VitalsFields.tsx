"use client";

import { useState } from "react";
import { fromDisplayGlucose, glucoseRange, glucoseUnitLabel, toDisplayGlucose } from "@/lib/glucose";
import type { GlucoseUnit } from "@/lib/supabase/schema.types";

export interface Vitals {
  /** Always mmol/L in state and in storage; converted only for display. */
  glucoseMmolL: number | null;
  pulseBpm: number | null;
  bpSystolic: number | null;
  bpDiastolic: number | null;
}

export const EMPTY_VITALS: Vitals = {
  glucoseMmolL: null,
  pulseBpm: null,
  bpSystolic: null,
  bpDiastolic: null,
};

/**
 * Optional readings taken at the onset of an episode.
 *
 * Collapsed by default and never required. Most episodes will have none, and
 * putting four empty number boxes in front of someone who has just become
 * confused would make the form worse for the common case in order to serve the
 * rare one.
 *
 * The glucose field is the one worth the space. Post-meal brain fog with
 * confusion is a recognised presentation of reactive hypoglycaemia, and a
 * handful of readings taken while it is happening answers that question far
 * more directly than months of food logging can.
 */
export function VitalsFields({
  vitals,
  onChange,
  unit,
}: {
  vitals: Vitals;
  onChange: (next: Vitals) => void;
  unit: GlucoseUnit;
}) {
  const hasAny =
    vitals.glucoseMmolL !== null ||
    vitals.pulseBpm !== null ||
    vitals.bpSystolic !== null ||
    vitals.bpDiastolic !== null;

  const [open, setOpen] = useState(hasAny);
  const range = glucoseRange(unit);

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="w-full text-sm font-medium underline"
      >
        Add a reading (blood sugar, pulse, blood pressure)
      </button>
    );
  }

  function set(patch: Partial<Vitals>) {
    onChange({ ...vitals, ...patch });
  }

  /** Empty input means "no reading", which is different from zero. */
  function numberOrNull(raw: string): number | null {
    if (raw.trim() === "") return null;
    const value = Number(raw);
    return Number.isFinite(value) ? value : null;
  }

  return (
    <section className="space-y-4 rounded-2xl bg-white p-4">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-medium text-ink">Readings (optional)</h2>
        <span className="text-xs text-ink/50">Leave blank if you didn&apos;t measure</span>
      </div>

      <label className="block">
        <span className="text-sm text-ink/80">Blood sugar ({glucoseUnitLabel(unit)})</span>
        <input
          type="number"
          inputMode="decimal"
          min={range.min}
          max={range.max}
          step={range.step}
          value={
            vitals.glucoseMmolL === null ? "" : toDisplayGlucose(vitals.glucoseMmolL, unit)
          }
          onChange={(e) => {
            const shown = numberOrNull(e.target.value);
            // Converted back to mmol/L immediately, so the rest of the app --
            // and the database -- only ever sees one unit.
            set({ glucoseMmolL: shown === null ? null : fromDisplayGlucose(shown, unit) });
          }}
          className="mt-1 w-full rounded-xl border border-ink/15 bg-white px-4 py-3 outline-none focus:border-ink/40"
        />
      </label>

      <label className="block">
        <span className="text-sm text-ink/80">Pulse (bpm)</span>
        <input
          type="number"
          inputMode="numeric"
          min={20}
          max={300}
          value={vitals.pulseBpm ?? ""}
          onChange={(e) => set({ pulseBpm: numberOrNull(e.target.value) })}
          className="mt-1 w-full rounded-xl border border-ink/15 bg-white px-4 py-3 outline-none focus:border-ink/40"
        />
      </label>

      <div>
        <span className="text-sm text-ink/80">Blood pressure</span>
        <div className="mt-1 flex items-center gap-2">
          <input
            type="number"
            inputMode="numeric"
            min={40}
            max={300}
            placeholder="120"
            aria-label="Systolic blood pressure"
            value={vitals.bpSystolic ?? ""}
            onChange={(e) => set({ bpSystolic: numberOrNull(e.target.value) })}
            className="min-w-0 flex-1 rounded-xl border border-ink/15 bg-white px-4 py-3 outline-none focus:border-ink/40"
          />
          <span className="text-ink/40">/</span>
          <input
            type="number"
            inputMode="numeric"
            min={20}
            max={200}
            placeholder="80"
            aria-label="Diastolic blood pressure"
            value={vitals.bpDiastolic ?? ""}
            onChange={(e) => set({ bpDiastolic: numberOrNull(e.target.value) })}
            className="min-w-0 flex-1 rounded-xl border border-ink/15 bg-white px-4 py-3 outline-none focus:border-ink/40"
          />
        </div>
        {/* The database rejects half a pair outright, so say so before the save
            fails rather than after. */}
        {(vitals.bpSystolic === null) !== (vitals.bpDiastolic === null) && (
          <p className="mt-1 text-xs text-amber-800">
            Blood pressure needs both numbers, or neither.
          </p>
        )}
      </div>
    </section>
  );
}
