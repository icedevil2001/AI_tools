import { z } from "zod";
import { serverEnv } from "./supabase/env";

/**
 * OpenRouter vision client.
 *
 * Server-only. The API key must never reach the browser, so this module is
 * imported exclusively from the analyze-photo route handler.
 *
 * OpenRouter speaks the OpenAI-compatible chat-completions wire format, which
 * is the same shape used by poster_summary/poster_summary.py in this
 * repository -- a base64 data URI in an image_url content part, with the output
 * schema pinned by the system prompt.
 */

const OPENROUTER_BASE = "https://openrouter.ai/api/v1";

const SYSTEM_PROMPT = `You look at a photograph of something a person is about to eat and list its ingredients.

The photo is one of two things, and you must work out which:
  A) a MEAL on a plate, in a bowl, in a lunchbox, or in the hand
  B) the PACKAGING of a food product, showing its printed ingredients list

Return ONLY a JSON object of this exact shape, with no prose and no markdown fence:
{"is_label":boolean,"product_name":string|null,"ingredients_text":string|null,"contains":[string],"ingredients":[{"name":string,"confidence":number,"quantity_note":string|null}]}

If it is a MEAL (is_label false, product_name null, ingredients_text null, contains []):
- One entry per distinct ingredient you can actually see. Decompose composite dishes:
  a burger becomes bun, beef patty, cheese, lettuce, tomato, sauce.
- "name" is the plain everyday name of the ingredient, singular, no preparation
  adjectives unless they change what the food is. Prefer "sweet potato" over
  "potato" when that is what it is, but write "chicken" rather than "grilled chicken breast".
- "quantity_note" is a short free-text portion hint ("about half a plate", "2 slices")
  or null if you cannot tell.
- Include likely hidden ingredients ONLY if they are strongly implied by the dish
  and mark them with low confidence (e.g. cooking oil, salt).

If it is PACKAGING (is_label true):
- "ingredients_text" is the printed ingredients list copied out VERBATIM, exactly as
  printed, including percentages and parentheses. Null if no list is legible.
- "ingredients" splits that text into individual items. Keep additives as their own
  entries, including E-numbers, preservatives, colourings, emulsifiers, sweeteners and
  "natural flavourings". These matter most and a photograph of a plate can never show them.
- Where a sub-ingredient is in parentheses, list BOTH the parent and the parts:
  "chocolate (cocoa mass, sugar, soy lecithin)" gives chocolate, cocoa mass, sugar and
  soy lecithin.
- "contains" is the allergen warning line if present ("Contains: milk, wheat"), as a
  list of the named allergens. Empty array if there is none.
- "quantity_note" is always null for a label.
- NEVER infer an ingredient that is not printed. A plausible guess is indistinguishable
  from a transcription once stored, and this diary is meant to be handed to a doctor.

In both cases:
- "confidence" is your genuine certainty from 0 to 1 -- that the ingredient is present
  for a meal, or that you read the word correctly for a label. Labels are small and
  often blurred or curved; use low values freely. A hedged guess marked 0.3 is useful;
  a wrong guess marked 0.9 corrupts a medical diary.
- If the image contains no food and no ingredients list, return an empty ingredients array.`;

const PRODUCT_SEARCH_SYSTEM_PROMPT = `You find the published ingredients list for a named food or drink product.

Search the web. Prefer the manufacturer's own site, then a supermarket product page, then Open Food Facts. Do not answer from memory: products are reformulated, and a remembered list is a confident guess about a specific packet.

Return ONLY a JSON object of this exact shape, with no prose and no markdown fence:
{"found":boolean,"product_name":string|null,"ingredients_text":string|null,"sources":[string],"ingredients":[{"name":string,"confidence":number,"quantity_note":null}]}

Rules:
- "found" is false if you cannot locate a credible ingredients list. Say so rather than
  assembling a plausible one -- a wrong list here would be read as fact by someone
  trying to work out what is making them ill.
- "ingredients_text" is the list as published, copied out.
- "ingredients" splits that into individual items, keeping additives, E-numbers,
  preservatives, colourings, emulsifiers and sweeteners as their own entries, and
  listing both a parent and its bracketed parts.
- "sources" are the URLs you actually used. At least one when found is true.
- "confidence" reflects how well the page you found matches the product asked for.
  A generic "own brand tomato soup" page for a specific branded soup is a weak match:
  score it low. Use low values freely.
- "quantity_note" is always null.
- If the query does not name a food product at all, return found false and an empty
  ingredients array.`;

const ANALYSIS_SYSTEM_PROMPT = `You review a food and symptom diary and report what the data does and does not support.

You are given COUNTS THAT HAVE ALREADY BEEN COMPUTED from the database. Use those numbers exactly as given. Never calculate, estimate or invent a number of your own -- if a figure is not in the input, it does not go in the report. A fluent wrong number here is worse than no report, because a clinician cannot tell it apart from a real one.

Return ONLY a JSON object of this exact shape, with no prose and no markdown fence:
{"summary":string,"candidates":[{"name":string,"exposures":number,"followed_by_episode":number,"reasoning":string}],"ruled_out":[{"name":string,"exposures":number,"reasoning":string}],"confounders":[string],"questions_for_doctor":[string],"caveats":[string],"sources":[string]}

Rules:
- "summary" is a few short paragraphs in plain English, addressed to the family keeping the
  diary. No jargon, no hedging so heavy it says nothing, and no diagnosis. Say what stands
  out, what does not, and what would settle it.
- "candidates" are ingredients worth investigating, strongest first. Include the exposure
  and co-occurrence counts EXACTLY as supplied. In "reasoning", state the denominator in
  words -- "before 3 of the 4 times it was eaten" -- never a bare count. Something eaten at
  nearly every meal will precede nearly every episode; say so rather than ranking it.
- "ruled_out" are ingredients eaten often with few or no episodes following. These matter
  as much as the candidates: they shrink what has to be eliminated, and stop a family
  removing foods for no reason.
- "confounders" name the non-food explanations the data cannot currently separate -- poor
  sleep, alcohol, caffeine, stress, illness. If the daily check-ins are sparse, say that
  the food findings cannot be untangled from these at all.
- "questions_for_doctor" are specific and testable. Prefer things a clinician can act on:
  a blood test, a glucose reading at symptom onset, a structured elimination and
  reintroduction of one named food.
- "caveats" must include, in the family's own words, anything that genuinely limits the
  analysis: small numbers, gaps in the log, symptoms with no meal before them, the fact
  that co-occurrence in time is not cause, and that with many ingredients tested some will
  look related purely by chance.
- Use web search ONLY to look up what an unfamiliar ingredient or additive IS, and whether
  reactions to it are documented. Never search for, or infer, anything about this person.
  Put any page you used in "sources".
- If the data is too thin to support any candidate, say exactly that and return an empty
  candidates array. Reassurance invented to fill a report is a harm of its own.`;

const VOICE_SYSTEM_PROMPT = `You transcribe a short spoken description of something a person ate or drank, then list the ingredients.

Return ONLY a JSON object of this exact shape, with no prose and no markdown fence:
{"transcript":string,"kind":"meal"|"drink"|"snack"|"supplement","product_name":string|null,"ingredients":[{"name":string,"confidence":number,"quantity_note":string|null}]}

Rules:
- "transcript" is what was said, written out plainly. Do not tidy it into something
  they did not say. This is shown back to the person so they can catch a mishearing,
  which only works if it is faithful.
- "kind" classifies the whole entry. A cup of tea is a drink; a biscuit is a snack;
  a vitamin tablet is a supplement; anything substantial is a meal.
- "product_name" is set ONLY when a specific manufactured product is named -- a brand,
  a supermarket own-label line, a named bar or ready meal ("Heinz tomato soup",
  "Alpen light bar", "Tesco finest lasagne"). Give it as spoken, including the brand.
  Null for anything home-made, generic or described rather than named ("a cheese
  sandwich", "some soup", "chicken and rice"). When it is set, the real ingredients
  will be looked up from the packaging, so do not try to guess them in detail --
  list only what was actually said.
- "ingredients" decomposes what was described, one entry per distinct ingredient, the
  plain everyday singular name, no preparation adjectives unless they change what the
  food is. "A ham and cheese toastie" gives bread, ham and cheese.
- "confidence" is your genuine certainty from 0 to 1 that you heard the food correctly.
  Speech about food is full of near-homophones -- "quorn" and "corn", "cumin" and
  "cumberland" -- so use low values freely. A hedged guess marked 0.3 is useful; a
  wrong guess marked 0.9 corrupts a medical diary.
- "quantity_note" is a short portion hint if one was spoken ("two slices", "a big
  bowl"), otherwise null.
- If the audio contains no description of food, return an empty ingredients array and
  put whatever was said in "transcript".`;

export const ExtractedIngredientSchema = z.object({
  name: z.string().min(1).max(120),
  confidence: z.coerce.number().min(0).max(1),
  quantity_note: z.string().max(200).nullable().optional(),
});

export const ExtractionSchema = z.object({
  /** True when the photo was of packaging rather than a plate. */
  is_label: z.boolean().default(false),
  product_name: z.string().max(200).nullable().optional(),
  /** The printed list, copied out, so a human can check the split against it. */
  ingredients_text: z.string().max(4000).nullable().optional(),
  contains: z.array(z.string().max(80)).max(30).default([]),
  ingredients: z.array(ExtractedIngredientSchema).max(120),
});

export type ExtractedIngredient = z.infer<typeof ExtractedIngredientSchema>;
export type Extraction = z.infer<typeof ExtractionSchema>;

export const ProductSearchSchema = z.object({
  found: z.boolean().default(false),
  product_name: z.string().max(200).nullable().optional(),
  ingredients_text: z.string().max(4000).nullable().optional(),
  /** The pages the list came from, shown to the user so the claim is checkable. */
  sources: z.array(z.string().max(500)).max(10).default([]),
  ingredients: z.array(ExtractedIngredientSchema).max(120),
});

export type ProductSearch = z.infer<typeof ProductSearchSchema>;

export const AnalysisSchema = z.object({
  summary: z.string().max(8000),
  candidates: z
    .array(
      z.object({
        name: z.string().max(120),
        exposures: z.number().int().min(0),
        followed_by_episode: z.number().int().min(0),
        reasoning: z.string().max(1000),
      }),
    )
    .max(20)
    .default([]),
  ruled_out: z
    .array(
      z.object({
        name: z.string().max(120),
        exposures: z.number().int().min(0),
        reasoning: z.string().max(1000),
      }),
    )
    .max(20)
    .default([]),
  confounders: z.array(z.string().max(500)).max(20).default([]),
  questions_for_doctor: z.array(z.string().max(500)).max(20).default([]),
  caveats: z.array(z.string().max(500)).max(20).default([]),
  sources: z.array(z.string().max(500)).max(20).default([]),
});

export type DiaryAnalysis = z.infer<typeof AnalysisSchema>;

export const VoiceExtractionSchema = z.object({
  transcript: z.string().max(4000),
  kind: z.enum(["meal", "drink", "snack", "supplement"]).default("meal"),
  /**
   * Set when a specific manufactured product was named. Triggers a web lookup
   * of the real ingredients, because "Heinz tomato soup" spoken aloud carries
   * far more information than the model can decompose from the phrase alone --
   * and the additives, which are the point, are not in the phrase at all.
   */
  product_name: z.string().max(200).nullable().optional(),
  ingredients: z.array(ExtractedIngredientSchema).max(60),
});

export type VoiceExtraction = z.infer<typeof VoiceExtractionSchema>;

export class VisionError extends Error {
  constructor(
    message: string,
    readonly kind: "config" | "upstream" | "malformed",
  ) {
    super(message);
    this.name = "VisionError";
  }
}

/**
 * Models sometimes wrap JSON in a markdown fence or add a sentence before it,
 * despite instructions. Recovering from that is cheap and avoids discarding a
 * response that is otherwise perfectly good.
 */
function extractJsonObject(text: string): string {
  const trimmed = text.trim();

  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
  if (fenced) return fenced[1].trim();

  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start !== -1 && end > start) return trimmed.slice(start, end + 1);

  return trimmed;
}

/**
 * Verify the configured model slug exists on OpenRouter.
 *
 * Worth a network round trip because the failure it prevents is otherwise
 * baffling: a plain 404 at the moment the user takes their first photo, with
 * nothing pointing at the environment variable that caused it.
 */
export async function verifyModelSlug(): Promise<
  { ok: true } | { ok: false; message: string }
> {
  const model = serverEnv.openRouterVisionModel();

  try {
    const res = await fetch(`${OPENROUTER_BASE}/models`, {
      headers: { Authorization: `Bearer ${serverEnv.openRouterApiKey()}` },
    });
    if (!res.ok) {
      return { ok: false, message: `Could not reach OpenRouter to verify the model (HTTP ${res.status}).` };
    }
    const body = (await res.json()) as { data?: Array<{ id?: string }> };
    const ids = (body.data ?? []).map((m) => m.id).filter(Boolean) as string[];

    if (!ids.includes(model)) {
      const suggestions = ids
        .filter((id) => id.startsWith("openai/"))
        .slice(0, 8)
        .join(", ");
      return {
        ok: false,
        message:
          `OPENROUTER_VISION_MODEL is set to "${model}", which OpenRouter does not list. ` +
          `Set it to a valid slug from https://openrouter.ai/models` +
          (suggestions ? ` -- available OpenAI models include: ${suggestions}` : ""),
      };
    }
    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      message: `Could not reach OpenRouter to verify the model: ${(error as Error).message}`,
    };
  }
}

/** A chat content part: text, an image data URI, or recorded audio. */
type ContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } }
  | { type: "input_audio"; input_audio: { data: string; format: string } };

/**
 * One structured call to OpenRouter, shared by every model path in the app.
 *
 * There are three of them -- a photo of a plate, a photo of an ingredients
 * label, and speech -- and they differ only in the prompt, the content parts
 * and the response shape. Everything else (auth, attribution headers, the
 * timeout, the 404-means-check-the-slug hint, JSON extraction from a model that
 * fenced its output, schema validation) is identical and error-prone, so it
 * lives here once.
 *
 * `envVarName` exists only so the 404 message can name the variable the caller
 * needs to change. That hint is the difference between a two-minute fix and an
 * afternoon, because a wrong model slug looks exactly like an outage.
 */
async function callStructured<T>({
  model,
  envVarName,
  systemPrompt,
  content,
  schema,
  tools,
}: {
  model: string;
  envVarName: string;
  systemPrompt: string;
  content: ContentPart[];
  /**
   * Server-side tools OpenRouter runs on our behalf, currently only web search.
   * Omitted for every path that must rely on the image or audio in front of it
   * rather than going looking for corroboration.
   */
  tools?: Array<{ type: string; parameters?: Record<string, unknown> }>;
  // zod 4's `ZodType<Output, Input>` leaves Input as `unknown`, so T binds to the
  // parsed output even when the schema uses `.default()`.
  schema: z.ZodType<T>;
}): Promise<{ data: T; raw: unknown; model: string }> {
  let apiKey: string;
  try {
    apiKey = serverEnv.openRouterApiKey();
  } catch (error) {
    throw new VisionError((error as Error).message, "config");
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
  };
  const siteUrl = serverEnv.openRouterSiteUrl();
  if (siteUrl) headers["HTTP-Referer"] = siteUrl;
  headers["X-Title"] = serverEnv.openRouterSiteName();

  let response: Response;
  try {
    response = await fetch(`${OPENROUTER_BASE}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model,
        // Ask for JSON explicitly -- but ONLY when no server tool is attached.
        //
        // OpenAI's provider rejects the combination outright: "Web Search
        // cannot be used with JSON mode", HTTP 400. So the search-backed paths
        // ask for JSON in the prompt alone and lean on extractJsonObject to
        // recover it from a fenced or prefaced reply, which is exactly the case
        // that helper was written for.
        ...(tools ? {} : { response_format: { type: "json_object" } }),
        temperature: 0.2,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content },
        ],
        ...(tools ? { tools } : {}),
      }),
      // Web search adds a fetch-and-read round trip before the model answers.
      signal: AbortSignal.timeout(tools ? 90_000 : 60_000),
    });
  } catch (error) {
    throw new VisionError(`Could not reach OpenRouter: ${(error as Error).message}`, "upstream");
  }

  const rawBody = await response.text();

  if (!response.ok) {
    const hint =
      response.status === 404
        ? ` The model "${model}" may not exist -- check ${envVarName}.`
        : "";
    throw new VisionError(
      `OpenRouter returned HTTP ${response.status}.${hint} ${rawBody.slice(0, 400)}`,
      "upstream",
    );
  }

  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(rawBody);
  } catch {
    throw new VisionError("OpenRouter returned a non-JSON body.", "malformed");
  }

  const text = (parsedBody as { choices?: Array<{ message?: { content?: string } }> })
    ?.choices?.[0]?.message?.content;

  if (typeof text !== "string" || text.trim() === "") {
    throw new VisionError("The model returned an empty response.", "malformed");
  }

  let candidate: unknown;
  try {
    candidate = JSON.parse(extractJsonObject(text));
  } catch {
    throw new VisionError("The model's response was not valid JSON.", "malformed");
  }

  const parsed = schema.safeParse(candidate);
  if (!parsed.success) {
    throw new VisionError(
      `The model's response did not match the expected shape: ${parsed.error.issues
        .map((i) => `${i.path.join(".")}: ${i.message}`)
        .join("; ")}`,
      "malformed",
    );
  }

  return { data: parsed.data, raw: parsedBody, model };
}

/**
 * Send a food photo to the vision model and return the parsed ingredient list
 * alongside the untouched response body (persisted to foodlog.ai_extractions).
 *
 * @param imageDataUrl a `data:image/...;base64,...` URI, already resized client-side
 */
export async function extractIngredients(imageDataUrl: string): Promise<{
  extraction: Extraction;
  raw: unknown;
  model: string;
}> {
  const { data, raw, model } = await callStructured({
    model: serverEnv.openRouterVisionModel(),
    envVarName: "OPENROUTER_VISION_MODEL",
    systemPrompt: SYSTEM_PROMPT,
    content: [
      { type: "text", text: "List the ingredients in this meal." },
      { type: "image_url", image_url: { url: imageDataUrl } },
    ],
    schema: ExtractionSchema,
  });

  return { extraction: data, raw, model };
}

/**
 * Look up a named product's ingredients on the web.
 *
 * For the case the camera cannot cover: the packet is in the bin, the meal came
 * from a restaurant, or someone is recalling what they ate yesterday. Typing
 * "Heinz tomato soup" should not mean typing out fourteen ingredients.
 *
 * Uses OpenRouter's server-side web search rather than the model's memory,
 * because recipes are reformulated and a remembered ingredient list is a
 * confident guess about a specific product -- the worst possible kind of entry
 * in a diary meant to identify a trigger. Every result therefore carries the
 * pages it came from, and the UI shows them.
 *
 * Runs on a deliberately small model: the work is reading a page and copying a
 * list, not reasoning.
 */
export async function searchProductIngredients(query: string): Promise<{
  result: ProductSearch;
  raw: unknown;
  model: string;
}> {
  const { data, raw, model } = await callStructured({
    model: serverEnv.openRouterSearchModel(),
    envVarName: "OPENROUTER_SEARCH_MODEL",
    systemPrompt: PRODUCT_SEARCH_SYSTEM_PROMPT,
    content: [
      {
        type: "text",
        text: `Find the ingredients list for this food product: ${query}`,
      },
    ],
    schema: ProductSearchSchema,
    // Server-side web search. The older `:online` model suffix and the
    // `plugins` array are both deprecated in favour of this tool form.
    tools: [{ type: "openrouter:web_search", parameters: { max_results: 5 } }],
  });

  return { result: data, raw, model };
}

/**
 * Transcribe a spoken description of a meal and parse it into ingredients.
 *
 * Transcription and parsing happen in one call rather than two: it is cheaper,
 * it is one fewer thing to fail, and the model does a better job of "two slices
 * of that sourdough with the seeds" when it can see the words and the task at
 * the same time.
 *
 * @param audioBase64 raw base64, no data-URI prefix
 * @param format the container, e.g. "mp4" on iOS or "webm" elsewhere
 */
export async function transcribeMeal(
  audioBase64: string,
  format: string,
): Promise<{ result: VoiceExtraction; raw: unknown; model: string }> {
  const { data, raw, model } = await callStructured({
    model: serverEnv.openRouterAudioModel(),
    envVarName: "OPENROUTER_AUDIO_MODEL",
    systemPrompt: VOICE_SYSTEM_PROMPT,
    content: [
      { type: "text", text: "Transcribe this and list the ingredients mentioned." },
      { type: "input_audio", input_audio: { data: audioBase64, format } },
    ],
    schema: VoiceExtractionSchema,
  });

  return { result: data, raw, model };
}

/**
 * Narrate a diary whose statistics have already been computed.
 *
 * Runs on the largest model of the three paths, because this is the one asked
 * to reason rather than to transcribe -- and it runs at most once a fortnight,
 * so the cost is a rounding error against the vision calls.
 *
 * Web search is enabled deliberately but narrowly: looking up what E471 is, or
 * whether reactions to a preservative are documented, is exactly the kind of
 * reference work that makes the report useful to a family. The prompt forbids
 * searching for anything about the person.
 */
export async function analyseDiary(dataset: unknown): Promise<{
  analysis: DiaryAnalysis;
  raw: unknown;
  model: string;
}> {
  const { data, raw, model } = await callStructured({
    model: serverEnv.openRouterAnalysisModel(),
    envVarName: "OPENROUTER_ANALYSIS_MODEL",
    systemPrompt: ANALYSIS_SYSTEM_PROMPT,
    content: [
      {
        type: "text",
        text:
          "Here is the diary, with all counts already computed. Report on it.\n\n" +
          JSON.stringify(dataset, null, 2),
      },
    ],
    schema: AnalysisSchema,
    tools: [{ type: "openrouter:web_search", parameters: { max_results: 5 } }],
  });

  return { analysis: data, raw, model };
}
