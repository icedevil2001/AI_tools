"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { saveDailyContext } from "@/app/checkin/actions";
import type { DailyContext } from "@/lib/supabase/schema.types";

/**
 * The twenty-second check-in.
 *
 * Every field is optional, and the form says so. This is not politeness: the
 * alternative is someone abandoning the whole thing because they cannot recall
 * how many units they drank, and a day with only "slept badly" recorded is
 * enormously more useful than a day with nothing.
 *
 * The controls are all taps rather than typing. Nine numeric inputs would take
 * two minutes and get filled in for about a week.
 */

const SCALE = [1, 2, 3, 4, 5];

const SLEEP_QUALITY_LABELS = ["Terrible", "Poor", "OK", "Good", "Great"];
const STRESS_LABELS = ["Calm", "Mild", "Moderate", "High", "Very high"];
const HYDRATION_LABELS = ["Barely", "A little", "Some", "Plenty", "Lots"];

function Scale({
  label,
  value,
  onChange,
  captions,
}: {
  label: string;
  value: number | null;
  onChange: (next: number | null) => void;
  captions: string[];
}) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-sm font-medium text-ink">{label}</span>
        <span className="text-xs text-ink/50">
          {value === null ? "not saying" : captions[value - 1]}
        </span>
      </div>
      <div className="mt-2 flex gap-2">
        {SCALE.map((n) => (
          <button
            key={n}
            type="button"
            aria-pressed={value === n}
            // Tapping the selected value again clears it. Without that, a
            // mis-tap is permanent for the day and the person has recorded a
            // number they do not believe.
            onClick={() => onChange(value === n ? null : n)}
            className={[
              "flex-1 rounded-xl border py-3 text-sm tabular-nums",
              value === n ? "border-ink bg-ink text-cream" : "border-ink/15 bg-white text-ink",
            ].join(" ")}
          >
            {n}
          </button>
        ))}
      </div>
    </div>
  );
}

function Stepper({
  label,
  value,
  onChange,
  step = 1,
  max,
  suffix,
}: {
  label: string;
  value: number | null;
  onChange: (next: number | null) => void;
  step?: number;
  max: number;
  suffix: string;
}) {
  const current = value ?? 0;
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-sm font-medium text-ink">{label}</span>
        <span className="text-xs text-ink/50">
          {value === null ? "not saying" : `${value} ${suffix}`}
        </span>
      </div>
      <div className="mt-2 flex items-center gap-2">
        <button
          type="button"
          onClick={() => onChange(current - step < 0 ? null : Math.round((current - step) * 10) / 10)}
          className="h-12 w-12 shrink-0 rounded-xl border border-ink/15 bg-white text-lg"
          aria-label={`Less ${label.toLowerCase()}`}
        >
          −
        </button>
        <div className="flex-1 rounded-xl bg-white py-3 text-center text-base tabular-nums">
          {value === null ? "—" : value}
        </div>
        <button
          type="button"
          onClick={() => onChange(Math.min(max, Math.round((current + step) * 10) / 10))}
          className="h-12 w-12 shrink-0 rounded-xl border border-ink/15 bg-white text-lg"
          aria-label={`More ${label.toLowerCase()}`}
        >
          +
        </button>
      </div>
    </div>
  );
}

export function CheckinForm({
  onDate,
  dateLabel,
  existing,
  yesterdayMedications,
}: {
  onDate: string;
  dateLabel: string;
  existing: DailyContext | null;
  yesterdayMedications: string[];
}) {
  const router = useRouter();

  const [sleepHours, setSleepHours] = useState<number | null>(existing?.sleep_hours ?? null);
  const [sleepQuality, setSleepQuality] = useState<number | null>(existing?.sleep_quality ?? null);
  const [stress, setStress] = useState<number | null>(existing?.stress ?? null);
  const [alcohol, setAlcohol] = useState<number | null>(existing?.alcohol_units ?? null);
  const [caffeine, setCaffeine] = useState<number | null>(existing?.caffeine_servings ?? null);
  const [exercise, setExercise] = useState<number | null>(existing?.exercise_minutes ?? null);
  const [unwell, setUnwell] = useState<boolean | null>(existing?.unwell ?? null);
  const [hydration, setHydration] = useState<number | null>(existing?.hydration ?? null);
  const [notes, setNotes] = useState(existing?.notes ?? "");

  // Medications carry over from yesterday, because they genuinely are the same
  // most days. Nothing else is pre-filled: copying yesterday's sleep or stress
  // forward would invent data, and inventing data is the one thing this app
  // must never do.
  const [medications, setMedications] = useState<string[]>(
    existing?.medications?.length ? existing.medications : yesterdayMedications,
  );
  const [draft, setDraft] = useState("");

  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  function addMedication() {
    const value = draft.trim();
    if (!value || medications.includes(value)) return;
    setMedications((current) => [...current, value]);
    setDraft("");
  }

  async function handleSave() {
    setBusy(true);
    setMessage(null);

    const result = await saveDailyContext({
      onDate,
      sleepHours: sleepHours,
      sleepQuality,
      stress,
      alcoholUnits: alcohol,
      caffeineServings: caffeine,
      exerciseMinutes: exercise,
      unwell,
      medications,
      hydration,
      notes: notes || null,
    });

    setBusy(false);
    if (!result.ok) {
      setMessage(result.error ?? "Could not save that.");
      return;
    }
    setSaved(true);
    router.refresh();
  }

  return (
    <div className="space-y-6">
      <p className="rounded-xl bg-white px-4 py-3 text-sm text-ink/70">
        For <span className="font-medium text-ink">{dateLabel}</span>. Everything here is
        optional — fill in what you know and skip the rest.
      </p>

      <Stepper
        label="Hours of sleep"
        value={sleepHours}
        onChange={setSleepHours}
        step={0.5}
        max={24}
        suffix="hours"
      />

      <Scale
        label="How was the sleep?"
        value={sleepQuality}
        onChange={setSleepQuality}
        captions={SLEEP_QUALITY_LABELS}
      />

      <Scale label="Stress" value={stress} onChange={setStress} captions={STRESS_LABELS} />

      <Stepper
        label="Alcohol"
        value={alcohol}
        onChange={setAlcohol}
        step={0.5}
        max={60}
        suffix="units"
      />

      <Stepper
        label="Caffeine"
        value={caffeine}
        onChange={setCaffeine}
        max={30}
        suffix="drinks"
      />

      <Stepper
        label="Exercise"
        value={exercise}
        onChange={setExercise}
        step={15}
        max={1440}
        suffix="minutes"
      />

      <Scale
        label="Drinking enough water?"
        value={hydration}
        onChange={setHydration}
        captions={HYDRATION_LABELS}
      />

      <div>
        <span className="text-sm font-medium text-ink">Feeling unwell otherwise?</span>
        <div className="mt-2 flex gap-2">
          {[
            { value: true, label: "Yes" },
            { value: false, label: "No" },
          ].map((option) => (
            <button
              key={option.label}
              type="button"
              aria-pressed={unwell === option.value}
              onClick={() => setUnwell(unwell === option.value ? null : option.value)}
              className={[
                "flex-1 rounded-xl border py-3 text-sm",
                unwell === option.value
                  ? "border-ink bg-ink text-cream"
                  : "border-ink/15 bg-white text-ink",
              ].join(" ")}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      <section>
        <h2 className="mb-2 text-sm font-medium text-ink">Medications and supplements</h2>
        {medications.length > 0 ? (
          <div className="flex flex-wrap gap-2">
            {medications.map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMedications((current) => current.filter((x) => x !== m))}
                className="rounded-full border border-ink bg-ink px-3.5 py-2 text-sm text-cream"
                aria-label={`Remove ${m}`}
              >
                {m} ×
              </button>
            ))}
          </div>
        ) : (
          <p className="text-sm text-ink/50">None recorded.</p>
        )}

        <div className="mt-3 flex gap-2">
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addMedication();
              }
            }}
            placeholder="Add one"
            aria-label="Add a medication or supplement"
            className="min-w-0 flex-1 rounded-xl border border-ink/15 bg-white px-4 py-3 text-base outline-none focus:border-ink/40"
          />
          <button
            type="button"
            onClick={addMedication}
            disabled={draft.trim() === ""}
            className="rounded-xl border border-ink/15 bg-white px-4 py-3 text-base font-medium disabled:opacity-40"
          >
            Add
          </button>
        </div>
      </section>

      <label className="block">
        <span className="text-sm font-medium text-ink">Anything else (optional)</span>
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          rows={3}
          className="mt-1 w-full rounded-xl border border-ink/15 bg-white px-4 py-3 outline-none focus:border-ink/40"
        />
      </label>

      <button
        type="button"
        onClick={handleSave}
        disabled={busy}
        className="w-full rounded-xl bg-ink px-4 py-4 text-base font-medium text-cream disabled:opacity-40"
      >
        {busy ? "Saving…" : existing ? "Update the check-in" : "Save the check-in"}
      </button>

      {saved && (
        <p role="status" className="text-center text-sm text-ink/60">
          Saved. You can come back and add to it any time today.
        </p>
      )}

      {message && (
        <p role="alert" className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {message}
        </p>
      )}
    </div>
  );
}
