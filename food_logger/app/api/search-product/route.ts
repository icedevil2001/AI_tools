import { NextResponse } from "next/server";
import { z } from "zod";
import { VisionError, searchProductIngredients } from "@/lib/openrouter";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
// A web search plus a model call; slower than a plain completion.
export const maxDuration = 90;

const RequestSchema = z.object({
  query: z.string().min(2).max(200),
});

/**
 * Find a product's ingredients by name.
 *
 * The fallback for everything the camera cannot reach: the packet is already in
 * the bin, the food came from a restaurant, or someone is reconstructing
 * yesterday. It costs a fraction of a penny per call, so it sits behind the
 * same authentication as every other paid endpoint.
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

  try {
    const { result, model } = await searchProductIngredients(parsed.data.query);

    if (!result.found || result.ingredients.length === 0) {
      return NextResponse.json({
        found: false,
        error:
          "Couldn't find a reliable ingredients list for that. Try the barcode, or add the ingredients yourself.",
      });
    }

    return NextResponse.json({
      found: true,
      productName: result.product_name ?? null,
      ingredientsText: result.ingredients_text ?? null,
      // Returned so the UI can show where this came from. A list attributed to
      // nothing is indistinguishable from one the model invented.
      sources: result.sources,
      ingredients: result.ingredients,
      model,
    });
  } catch (error) {
    if (error instanceof VisionError) {
      const status = error.kind === "config" ? 500 : 502;
      console.error(`[search-product] ${error.kind}: ${error.message}`);
      return NextResponse.json(
        {
          error: "Couldn't search for that just now. Add the ingredients yourself.",
          detail: error.message,
          recoverable: true,
        },
        { status },
      );
    }

    console.error("[search-product] unexpected", error);
    return NextResponse.json(
      { error: "Couldn't search for that just now.", recoverable: true },
      { status: 500 },
    );
  }
}
