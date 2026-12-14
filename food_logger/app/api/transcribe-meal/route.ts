import { NextResponse } from "next/server";
import { z } from "zod";
import { VisionError, searchProductIngredients, transcribeMeal } from "@/lib/openrouter";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
// Transcription, then possibly a web search for a named product on top.
export const maxDuration = 90;

const RequestSchema = z.object({
  /** Raw base64, no data-URI prefix. */
  audioBase64: z.string().min(1),
  /**
   * Container format, taken from the MediaRecorder mime type. iOS Safari
   * produces mp4/aac and everything else tends to produce webm/opus, so the
   * client reports what it actually recorded rather than the server assuming.
   */
  format: z.enum(["mp4", "m4a", "webm", "ogg", "wav", "mp3"]),
});

/** ~10MB of base64. A spoken meal description is a few seconds long. */
const MAX_AUDIO_LENGTH = 10_000_000;

/**
 * Turn a spoken description of a meal into ingredient chips.
 *
 * The most valuable input path when someone is mid-episode: describing lunch
 * out loud is possible when reading a form and tapping small targets is not.
 */
export async function POST(request: Request) {
  const supabase = await createClient();

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Expected a JSON body." }, { status: 400 });
  }

  const parsed = RequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues.map((i) => i.message).join("; ") },
      { status: 400 },
    );
  }

  if (parsed.data.audioBase64.length > MAX_AUDIO_LENGTH) {
    return NextResponse.json({ error: "That recording is too long." }, { status: 413 });
  }

  try {
    const { result, raw, model } = await transcribeMeal(
      parsed.data.audioBase64,
      parsed.data.format,
    );

    // Naming a product out loud is the same request as typing it into the
    // search box, so it gets the same answer. Decomposing "Heinz tomato soup"
    // from the phrase alone would produce tomato and water and miss every
    // additive -- which are the entries most likely to matter.
    let productName: string | null = result.product_name?.trim() || null;
    let ingredients = result.ingredients;
    let sources: string[] = [];

    if (productName) {
      try {
        const found = await searchProductIngredients(productName);
        if (found.result.found && found.result.ingredients.length > 0) {
          ingredients = found.result.ingredients;
          sources = found.result.sources;
          productName = found.result.product_name ?? productName;
        }
      } catch (error) {
        // The transcription is still worth returning. Falling back to whatever
        // the model heard is strictly better than failing the whole recording
        // because a lookup was unavailable.
        console.error("[transcribe-meal] product lookup failed:", (error as Error).message);
      }
    }

    return NextResponse.json({
      // Always returned, and the client always shows it. A mis-heard word has
      // to be visible as a word -- otherwise "quorn" silently becomes "corn"
      // and the diary records a food that was never eaten.
      transcript: result.transcript,
      kind: result.kind,
      productName,
      // Empty unless a lookup actually happened, so the UI can distinguish
      // "these came off a packet" from "these are what we heard".
      sources,
      ingredients,
      model,
      raw,
    });
  } catch (error) {
    if (error instanceof VisionError) {
      const status = error.kind === "config" ? 500 : 502;
      console.error(`[transcribe-meal] ${error.kind}: ${error.message}`);
      return NextResponse.json(
        {
          error: "Couldn't make out that recording. Type it in instead.",
          detail: error.message,
          recoverable: true,
        },
        { status },
      );
    }

    console.error("[transcribe-meal] unexpected", error);
    return NextResponse.json(
      {
        error: "Couldn't make out that recording. Type it in instead.",
        recoverable: true,
      },
      { status: 500 },
    );
  }
}
