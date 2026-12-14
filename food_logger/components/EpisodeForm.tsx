"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { endEpisode, saveEpisode, startEpisode } from "@/app/episode/actions";
import { updateEpisode } from "@/app/history/actions";
import { formatGap, fromLocalInputValue, toLocalInputValue } from "@/lib/time";
import { useMounted } from "@/lib/useMounted";
import { EMPTY_VITALS, VitalsFields, type Vitals } from "./VitalsFields";
import type { EpisodeWithTiming, GlucoseUnit } from "@/lib/supabase/schema.types";

/**
 * Common symptoms as quick-tap options. Free text stays available because a
 * fixed list would quietly discourage recording anything not on it.
 */
const COMMON_SYMPTOMS = [
  "Brain fog",
  "Lightheaded",
  "Dizzy",
  "Fatigue",
  "Nausea",
  "Headache",
  "Racing heart",
  "Sweating",
  "Bloating",
  "Shaky",
];

export function EpisodeForm({
  ongoing,
  minutesSinceLastMeal,
  glucoseUnit,
}: {
  ongoing: EpisodeWithTiming | null;
  minutesSinceLastMeal: number | null;
  glucoseUnit: GlucoseUnit;
}) {
  const router = useRouter();
  const mounted = useMounted();

  const [symptoms, setSymptoms] = useState<string[]>(ongoing?.symptoms ?? []);
  const [custom, setCustom] = useState("");
  const [severity, setSeverity] = useState(ongoing?.severity ?? 5);
  const [startedAt, setStartedAt] = useState(() => toLocalInputValue(new Date()));
  const [stillGoing, setStillGoing] = useState(true);
  const [endedAt, setEndedAt] = useState(() => toLocalInputValue(new Date()));
  const [notes, setNotes] = useState("");
  const [vitals, setVitals] = useState<Vitals>(
    ongoing
      ? {
          glucoseMmolL: ongoing.glucose_mmol_l,
          pulseBpm: ongoing.pulse_bpm,
          bpSystolic: ongoing.bp_systolic,
          bpDiastolic: ongoing.bp_diastolic,
        }
      : EMPTY_VITALS,
  );
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  // Set when the server reports a near-duplicate, so the save can be repeated
  // with the override rather than the person having to work out why it failed.
  const [confirmDuplicate, setConfirmDuplicate] = useState(false);

  function toggle(symptom: string) {
    setSymptoms((prev) =>
      prev.includes(symptom) ? prev.filter((s) => s !== symptom) : [...prev, symptom],
    );
  }

  function addCustom() {
    const value = custom.trim();
    if (!value || symptoms.includes(value)) return;
    setSymptoms((prev) => [...prev, value]);
    setCustom("");
  }

  /**
   * Capture the moment and nothing else.
   *
   * The point of this button is that it works when reading a form is hard, so
   * it asks for no input at all -- the symptoms are collected from the panel
   * that replaces it once the episode is open.
   */
  async function handleStartNow() {
    setBusy(true);
    setMessage(null);
    const result = await startEpisode();
    setBusy(false);
    if (!result.ok) {
      setMessage(result.error ?? "Could not start that.");
      return;
    }
    router.refresh();
  }

  async function handleEndOngoing() {
    if (!ongoing) return;

    // Checked before the round trip so the message arrives instantly, and again
    // server-side in endEpisode, which is what actually enforces it.
    if (symptoms.length === 0) {
      setMessage("Add at least one symptom before closing this off.");
      return;
    }

    setBusy(true);
    setMessage(null);

    // Save whatever detail was added while the episode was open, then close it.
    // Two calls rather than one because ending is its own action with its own
    // ordering check, and because a failure to save the detail must not close
    // the episode anyway.
    const saved = await updateEpisode({
      episodeId: ongoing.id,
      startedAt: ongoing.started_at,
      endedAt: null,
      symptoms,
      severity,
      notes: notes || null,
      glucoseMmolL: vitals.glucoseMmolL,
      pulseBpm: vitals.pulseBpm,
      bpSystolic: vitals.bpSystolic,
      bpDiastolic: vitals.bpDiastolic,
    });

    if (!saved.ok) {
      setBusy(false);
      setMessage(saved.error ?? "Could not save those symptoms.");
      return;
    }

    const result = await endEpisode({
      episodeId: ongoing.id,
      endedAt: new Date().toISOString(),
    });
    setBusy(false);
    if (!result.ok) {
      setMessage(result.error ?? "Could not end that episode.");
      return;
    }
    router.refresh();
  }

  async function handleSave(allowNearDuplicate = false) {
    if (symptoms.length === 0) {
      setMessage("Pick at least one symptom.");
      return;
    }
    setBusy(true);
    setMessage(null);

    const result = await saveEpisode({
      allowNearDuplicate,
      startedAt: fromLocalInputValue(startedAt),
      endedAt: stillGoing ? null : fromLocalInputValue(endedAt),
      glucoseMmolL: vitals.glucoseMmolL,
      pulseBpm: vitals.pulseBpm,
      bpSystolic: vitals.bpSystolic,
      bpDiastolic: vitals.bpDiastolic,
      symptoms,
      severity,
      notes: notes || null,
    });

    setBusy(false);
    if (!result.ok) {
      setConfirmDuplicate(Boolean((result as { nearDuplicate?: boolean }).nearDuplicate));
      setMessage(result.error ?? "Could not save that.");
      return;
    }
    setConfirmDuplicate(false);
    router.push("/history");
    router.refresh();
  }

  // Rendered in both branches: before an episode exists, and inside the
  // in-progress panel, where it collects the detail that the one-tap start
  // deliberately did not ask for.
  const symptomPicker = (
    <>
    <section>
      <h2 className="mb-2 text-sm font-medium text-ink">What are you feeling?</h2>
      <div className="flex flex-wrap gap-2">
        {COMMON_SYMPTOMS.map((symptom) => {
          const selected = symptoms.includes(symptom);
          return (
            <button
              key={symptom}
              type="button"
              aria-pressed={selected}
              onClick={() => toggle(symptom)}
              className={[
                "rounded-full border px-3.5 py-2 text-sm",
                selected
                  ? "border-ink bg-ink text-cream"
                  : "border-ink/15 bg-white text-ink",
              ].join(" ")}
            >
              {symptom}
            </button>
          );
        })}
      </div>

      {symptoms.filter((s) => !COMMON_SYMPTOMS.includes(s)).length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2">
          {symptoms
            .filter((s) => !COMMON_SYMPTOMS.includes(s))
            .map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => toggle(s)}
                className="rounded-full border border-ink bg-ink px-3.5 py-2 text-sm text-cream"
              >
                {s} ×
              </button>
            ))}
        </div>
      )}

      <div className="mt-3 flex gap-2">
        <input
          value={custom}
          onChange={(e) => setCustom(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              addCustom();
            }
          }}
          placeholder="Something else"
          aria-label="Add another symptom"
          className="min-w-0 flex-1 rounded-xl border border-ink/15 bg-white px-4 py-3 outline-none focus:border-ink/40"
        />
        <button
          type="button"
          onClick={addCustom}
          disabled={custom.trim() === ""}
          className="rounded-xl border border-ink/15 bg-white px-4 py-3 font-medium disabled:opacity-40"
        >
          Add
        </button>
      </div>
    </section>

    <label className="block">
      <span className="text-sm font-medium text-ink">
        How bad is it? <span className="tabular-nums font-semibold">{severity}</span>/10
      </span>
      <input
        type="range"
        min={1}
        max={10}
        step={1}
        value={severity}
        onChange={(e) => setSeverity(Number(e.target.value))}
        className="mt-3 w-full accent-ink"
      />
      <span className="flex justify-between text-xs text-ink/50">
        <span>Barely there</span>
        <span>Unbearable</span>
      </span>
    </label>
    </>
  );

  // An episode already in progress takes over the screen: the useful action is
  // to close it, not to start a second one on top.
  if (ongoing) {
    return (
      <div className="space-y-5">
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-5">
          <p className="text-sm font-medium text-amber-900">An episode is in progress</p>
          <p className="mt-1 text-sm text-amber-900/80">
            {mounted
              ? `Started ${formatGap(
                  Math.round((Date.now() - new Date(ongoing.started_at).getTime()) / 60000),
                )} ago`
              : "Started earlier"}
            {ongoing.symptoms.length > 0 && <> — {ongoing.symptoms.join(", ")}</>}.
          </p>

          {ongoing.symptoms.length === 0 && (
            <p className="mt-3 text-sm text-amber-900/80">
              No detail recorded yet — add what you&apos;re feeling below whenever you can.
            </p>
          )}

          <button
            type="button"
            onClick={handleEndOngoing}
            disabled={busy}
            className="mt-4 w-full rounded-xl bg-ink px-4 py-3 text-base font-medium text-cream disabled:opacity-40"
          >
            {busy ? "Saving…" : "It's over now"}
          </button>
        </div>

        {/* The detail the one-tap start skipped. Filling it in is what makes
            the episode closable -- endEpisode refuses to close one with no
            symptoms, because an entry saying something happened without saying
            what is unusable to a clinician and counts as an effect-free event
            in any later analysis. */}
        {symptomPicker}

      <VitalsFields vitals={vitals} onChange={setVitals} unit={glucoseUnit} />

        <VitalsFields vitals={vitals} onChange={setVitals} unit={glucoseUnit} />

        <label className="block">
          <span className="text-sm font-medium text-ink">Notes (optional)</span>
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            rows={3}
            className="mt-1 w-full rounded-xl border border-ink/15 bg-white px-4 py-3 outline-none focus:border-ink/40"
          />
        </label>

        {message && (
          <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-800">
            {message}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* The first thing on the screen, and the largest target on it. Someone
          whose symptoms have just started is the least able to work through a
          form, and the start time is the one fact that cannot be reconstructed
          accurately later -- every latency in the diary is measured from it.
          Everything else can be filled in once it passes. */}
      <button
        type="button"
        onClick={handleStartNow}
        disabled={busy}
        className="w-full rounded-2xl bg-ink px-4 py-5 text-base font-medium text-cream disabled:opacity-40"
      >
        {busy ? "Saving…" : "Something's starting — log it now"}
      </button>
      <p className="-mt-3 text-center text-xs text-ink/50">
        Records the time straight away. Add the details whenever you&apos;re able.
      </p>

      {minutesSinceLastMeal !== null && (
        <p className="rounded-xl bg-white px-4 py-3 text-sm text-ink/70">
          Your last logged meal was{" "}
          <span className="font-medium text-ink">{formatGap(minutesSinceLastMeal)}</span> ago.
        </p>
      )}

      {symptomPicker}

      <VitalsFields vitals={vitals} onChange={setVitals} unit={glucoseUnit} />

      <label className="block">
        <span className="text-sm font-medium text-ink">When did it start?</span>
        <input
          type="datetime-local"
            suppressHydrationWarning
          value={startedAt}
          onChange={(e) => setStartedAt(e.target.value)}
          className="mt-1 w-full rounded-xl border border-ink/15 bg-white px-4 py-3 outline-none focus:border-ink/40"
        />
      </label>

      <div>
        <label className="flex items-center gap-3">
          <input
            type="checkbox"
            checked={stillGoing}
            onChange={(e) => setStillGoing(e.target.checked)}
            className="h-5 w-5 accent-ink"
          />
          <span className="text-sm font-medium text-ink">It&apos;s still going on</span>
        </label>
        <p className="mt-1 text-xs text-ink/50">
          Leave this ticked and you can close it with one tap when it passes.
        </p>

        {!stillGoing && (
          <label className="mt-3 block">
            <span className="text-sm font-medium text-ink">When did it stop?</span>
            <input
              type="datetime-local"
            suppressHydrationWarning
              value={endedAt}
              onChange={(e) => setEndedAt(e.target.value)}
              className="mt-1 w-full rounded-xl border border-ink/15 bg-white px-4 py-3 outline-none focus:border-ink/40"
            />
          </label>
        )}
      </div>

      <label className="block">
        <span className="text-sm font-medium text-ink">Notes (optional)</span>
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          rows={3}
          placeholder="What you were doing, whether standing up brought it on, anything else."
          className="mt-1 w-full rounded-xl border border-ink/15 bg-white px-4 py-3 outline-none focus:border-ink/40"
        />
      </label>

      {message && (
        <div role="alert" className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <p>{message}</p>
          {confirmDuplicate && (
            <button
              type="button"
              disabled={busy}
              onClick={() => handleSave(true)}
              className="mt-2 font-medium underline disabled:opacity-40"
            >
              Log it anyway — this is a separate episode
            </button>
          )}
        </div>
      )}

      <button
        type="button"
        onClick={() => handleSave()}
        disabled={busy || symptoms.length === 0}
        className="w-full rounded-xl bg-ink px-4 py-4 text-base font-medium text-cream disabled:opacity-40"
      >
        {busy ? "Saving…" : "Save"}
      </button>
    </div>
  );
}
