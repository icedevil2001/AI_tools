"use client";

import { useEffect, useRef, useState } from "react";
import type { ChipIngredient } from "./IngredientChips";

/**
 * Describe a meal out loud instead of typing it.
 *
 * This is the input path that still works mid-episode. Reading a form, finding
 * small targets and spelling ingredients are all hard when someone is foggy and
 * losing their thread; saying "cheese sandwich and a packet of crisps" is not.
 *
 * The transcript is always shown next to the chips. That is the whole safety
 * mechanism here: speech about food is full of near-homophones -- quorn/corn,
 * cumin/Cumberland -- and a mishearing that arrives only as an ingredient chip
 * is indistinguishable from something the person actually ate.
 */

/**
 * Pick a container the browser will actually record.
 *
 * iOS Safari produces mp4/aac and rejects webm outright; everything else
 * prefers webm/opus. Hardcoding either one silently breaks recording on half
 * the devices, and the failure looks like a dead button.
 */
function pickMimeType(): { mimeType: string; format: string } | null {
  const candidates: Array<{ mimeType: string; format: string }> = [
    { mimeType: "audio/webm;codecs=opus", format: "webm" },
    { mimeType: "audio/webm", format: "webm" },
    { mimeType: "audio/mp4", format: "mp4" },
    { mimeType: "audio/mp4;codecs=mp4a.40.2", format: "mp4" },
    { mimeType: "audio/ogg;codecs=opus", format: "ogg" },
  ];

  if (typeof MediaRecorder === "undefined") return null;

  for (const candidate of candidates) {
    if (MediaRecorder.isTypeSupported(candidate.mimeType)) return candidate;
  }
  // Safari has historically returned false for everything while still
  // recording successfully with the default. Let it try.
  return { mimeType: "", format: "mp4" };
}

/** Base64 without the `data:...;base64,` prefix, which the API does not want. */
async function toBase64(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  let binary = "";
  const bytes = new Uint8Array(buffer);
  const chunk = 0x8000;
  // Chunked because String.fromCharCode(...bytes) overflows the call stack on
  // anything longer than a second or two of audio.
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

type Phase = "idle" | "recording" | "transcribing";

export function VoiceLog({
  onResult,
}: {
  onResult: (ingredients: ChipIngredient[], note: string | null) => void;
}) {
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const streamRef = useRef<MediaStream | null>(null);

  const [phase, setPhase] = useState<Phase>("idle");
  const [transcript, setTranscript] = useState<string | null>(null);
  const [product, setProduct] = useState<string | null>(null);
  const [sources, setSources] = useState<string[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [supported, setSupported] = useState(true);

  useEffect(() => {
    setSupported(
      typeof MediaRecorder !== "undefined" &&
        typeof navigator !== "undefined" &&
        Boolean(navigator.mediaDevices?.getUserMedia),
    );
    return () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  async function start() {
    setMessage(null);
    setTranscript(null);

    const picked = pickMimeType();
    if (!picked) {
      setSupported(false);
      return;
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      setMessage("Couldn't use the microphone. Check the permission and try again.");
      return;
    }

    streamRef.current = stream;
    chunksRef.current = [];

    const recorder = new MediaRecorder(
      stream,
      picked.mimeType ? { mimeType: picked.mimeType } : undefined,
    );
    recorderRef.current = recorder;

    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunksRef.current.push(event.data);
    };

    recorder.onstop = async () => {
      // Release the microphone before the network call, not after: leaving the
      // recording indicator on while a request is in flight looks like the app
      // is still listening.
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;

      const blob = new Blob(chunksRef.current, { type: picked.mimeType || "audio/mp4" });
      chunksRef.current = [];

      if (blob.size === 0) {
        setPhase("idle");
        setMessage("That recording came out empty. Try again.");
        return;
      }

      setPhase("transcribing");
      try {
        const res = await fetch("/api/transcribe-meal", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            audioBase64: await toBase64(blob),
            format: picked.format,
          }),
        });
        const body = await res.json();

        if (!res.ok) {
          setMessage(body.error ?? "Couldn't make that out. Type it in instead.");
          return;
        }

        setTranscript(body.transcript ?? null);
        setProduct(body.productName ?? null);
        setSources((body.sources ?? []) as string[]);

        const found = (body.ingredients ?? []) as Array<{
          name: string;
          confidence: number;
          quantity_note?: string | null;
        }>;

        if (found.length === 0) {
          setMessage("No food mentioned in that recording — check the transcript below.");
          return;
        }

        onResult(
          found.map((i) => ({
            name: i.name,
            source: "ai" as const,
            confidence: i.confidence,
            quantityNote: i.quantity_note ?? null,
          })),
          body.productName ?? null,
        );
      } catch (error) {
        setMessage((error as Error).message);
      } finally {
        setPhase("idle");
      }
    };

    recorder.start();
    setPhase("recording");
  }

  function stop() {
    recorderRef.current?.stop();
    recorderRef.current = null;
  }

  if (!supported) return null;

  return (
    <section>
      <h2 className="mb-2 text-sm font-medium text-ink">Or just say it</h2>

      <button
        type="button"
        onClick={phase === "recording" ? stop : start}
        disabled={phase === "transcribing"}
        className={[
          "w-full rounded-xl px-4 py-4 text-base font-medium disabled:opacity-40",
          phase === "recording"
            ? "bg-red-700 text-white"
            : "border border-ink/15 bg-white text-ink",
        ].join(" ")}
      >
        {phase === "recording"
          ? "Stop and use this"
          : phase === "transcribing"
            ? "Working it out…"
            : "Record what you ate"}
      </button>

      {phase === "recording" && (
        <p className="mt-2 text-center text-xs text-ink/50">
          Listening — say what you ate, then tap to stop.
        </p>
      )}

      {transcript && (
        <div className="mt-3 rounded-xl bg-white px-4 py-3">
          <p className="text-xs font-medium text-ink/60">What we heard</p>
          <p className="mt-1 text-sm text-ink/80">{transcript}</p>

          {/* Naming a product aloud triggers the same web lookup as typing it
              into the search box, so the ingredients come off the packaging
              rather than from the phrase. Saying where they came from is what
              makes that checkable. */}
          {sources.length > 0 && (
            <>
              <p className="mt-3 text-xs font-medium text-ink/60">
                Ingredients looked up for {product ?? "that product"}
              </p>
              <ul className="mt-1 space-y-0.5">
                {sources.map((url) => (
                  <li key={url} className="truncate text-xs text-ink/50">
                    {url}
                  </li>
                ))}
              </ul>
            </>
          )}

          <p className="mt-2 text-xs text-ink/50">
            Check this before saving — if a word came out wrong, fix the ingredients above.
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
