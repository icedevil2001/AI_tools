/**
 * Split a printed ingredients list into individual ingredients.
 *
 * Label text is a comma-separated list with nested parentheses and a pile of
 * regulatory noise:
 *
 *   Wheat Flour (Wheat Flour, Calcium Carbonate, Iron), Water, Sugar 4%,
 *   Palm Oil, Salt, Emulsifier (E471), Contains: Wheat.
 *
 * Doing this deterministically rather than asking a model matters because the
 * source text is already exact -- it was copied off the packet -- and a model
 * asked to "tidy" a list is a model that can quietly drop the additive at the
 * end. The model's job is transcription; splitting is arithmetic.
 *
 * Both the parent and its parts are kept. "Chocolate (cocoa mass, sugar, soy
 * lecithin)" yields all four: the parent is what the person would say they ate,
 * and the parts are what might actually be causing the trouble.
 */

/**
 * Prefixes that introduce an allergen statement rather than an ingredient.
 * These are advisory sentences, and folding them into the ingredient list would
 * record foods that are not in the product.
 */
const ALLERGEN_PREFIXES = [
  "contains",
  "may contain",
  "may also contain",
  "not suitable for",
  "made in a factory",
  "produced in a factory",
  "packed in a factory",
  "allergy advice",
  "for allergens",
  "see ingredients in bold",
];

/** Regulatory tail-ends that are not ingredients. */
const NOISE_PATTERNS = [
  /^ingredients?$/i,
  /^of which\b/i,
  /^average\b/i,
  /^nutrition/i,
  /^storage/i,
  /^best before/i,
  /^\d+(\.\d+)?\s*%?$/, // a stray percentage left after stripping
  // A bare number that lost its "E" during OCR. Deliberately NOT /^e?\d+$/:
  // that also matches "E471", and additives are the entire reason for reading
  // a label in the first place.
  /^\d{2,4}$/,
];

function isNoise(fragment: string): boolean {
  if (fragment.length < 2) return true;
  return NOISE_PATTERNS.some((p) => p.test(fragment));
}

function escapeForRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Allergen statements, wherever they appear.
 *
 * These are not reliably their own comma-fragment -- labels run them on after a
 * full stop ("...Sugar. Contains: Wheat, Milk.") or start a new line -- so they
 * have to be lifted out before the ingredient list is split. Left in, "Sugar.
 * Contains: Wheat" becomes a single ingredient with that entire string as its
 * name, and the diary records a food nobody ate.
 */
const ALLERGEN_STATEMENT = new RegExp(
  `(?:^|[.;,\\n]\\s*)(${ALLERGEN_PREFIXES.map(escapeForRegex).join("|")})\\b\\s*:?\\s*([^.\\n]*)`,
  "gi",
);

/** Words that appear in an advisory sentence but name no allergen. */
const NOT_AN_ALLERGEN = /\b(see|ingredients?|bold|advice|allergens?|factory|handles?|which)\b/i;

/**
 * Split on commas at the top level only, so that the commas inside a
 * parenthesised sub-list do not fragment it.
 *
 * A hand-written scanner rather than a regex: nesting is not a regular
 * language, and labels really do nest two deep
 * ("filling (chocolate (cocoa mass, sugar), cream)").
 */
function splitTopLevel(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";

  for (const char of text) {
    if (char === "(" || char === "[") {
      depth += 1;
      current += char;
    } else if (char === ")" || char === "]") {
      // Clamped at zero: an unbalanced closing bracket is a misread character,
      // and letting depth go negative would make every later comma look nested
      // and collapse the whole list into one entry.
      depth = Math.max(0, depth - 1);
      current += char;
    } else if ((char === "," || char === ";") && depth === 0) {
      parts.push(current);
      current = "";
    } else {
      current += char;
    }
  }

  parts.push(current);
  return parts;
}

/**
 * Remove every bracketed section and the brackets themselves.
 *
 * Depth-aware rather than a regex, for the two cases a regex gets wrong:
 * nesting ("Filling (Chocolate (Cocoa Mass, Sugar), Cream)", where an
 * innermost-first `\([^()]*\)` leaves the outer pair behind) and an unclosed
 * bracket from a misread character, where everything after it must still be
 * dropped from the parent's name.
 */
function stripBrackets(fragment: string): string {
  let depth = 0;
  let out = "";

  for (const char of fragment) {
    if (char === "(" || char === "[") {
      depth += 1;
    } else if (char === ")" || char === "]") {
      depth = Math.max(0, depth - 1);
    } else if (depth === 0) {
      out += char;
    }
  }

  return out;
}

/** Strip percentages, asterisks, and the bracketed part (handled separately). */
function cleanName(fragment: string): string {
  return stripBrackets(fragment)
    .replace(/\b\d+(\.\d+)?\s*%/g, " ")
    .replace(/[*†‡]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.,;:]+$/, "")
    .trim();
}

/** The text inside the outermost brackets of a fragment, if any. */
function bracketed(fragment: string): string | null {
  const open = fragment.indexOf("(");
  if (open === -1) return null;

  let depth = 0;
  for (let i = open; i < fragment.length; i += 1) {
    if (fragment[i] === "(") depth += 1;
    else if (fragment[i] === ")") {
      depth -= 1;
      if (depth === 0) return fragment.slice(open + 1, i);
    }
  }
  // Unclosed bracket -- take the rest of the fragment rather than dropping it.
  return fragment.slice(open + 1);
}

export interface ParsedLabel {
  ingredients: string[];
  /** Allergens named in a "Contains:" statement, lower-cased. */
  contains: string[];
}

export function parseIngredientsText(text: string | null | undefined): ParsedLabel {
  if (typeof text !== "string" || text.trim() === "") {
    return { ingredients: [], contains: [] };
  }

  // Drop a leading "Ingredients:" label without disturbing the rest.
  const withoutHeading = text.replace(/^\s*ingredients\s*:?\s*/i, "");

  const ingredients: string[] = [];
  const contains: string[] = [];
  const seen = new Set<string>();

  function push(name: string) {
    const cleaned = cleanName(name);
    if (!cleaned || isNoise(cleaned)) return;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    ingredients.push(cleaned);
  }

  function pushAllergens(listText: string) {
    // "wheat and milk" is as common as "wheat, milk", and both mean the same.
    for (const one of listText.replace(/\band\b/gi, ",").split(",")) {
      const value = cleanName(one).toLowerCase().replace(/[.]+$/, "").trim();
      if (!value || isNoise(value)) continue;
      if (NOT_AN_ALLERGEN.test(value)) continue;
      if (!contains.includes(value)) contains.push(value);
    }
  }

  // Lift out the allergen statements first, and split what remains. Doing it in
  // this order is what makes "...Sugar. Contains: Wheat" resolve to the
  // ingredient "Sugar" plus the allergen "wheat", instead of one ingredient
  // named after the whole sentence.
  const body = withoutHeading.replace(ALLERGEN_STATEMENT, (match, _prefix, list: string) => {
    pushAllergens(list);
    // Keep the leading delimiter so the fragment before it still terminates.
    return match.startsWith(".") || match.startsWith(",") || match.startsWith(";")
      ? match[0]
      : "";
  });

  for (const fragment of splitTopLevel(body)) {
    const trimmed = fragment.trim();
    if (!trimmed) continue;

    push(trimmed);

    const inner = bracketed(trimmed);
    if (inner) {
      // Recurse: sub-lists nest, and the inner parts are exactly the additives
      // worth capturing.
      const nested = parseIngredientsText(inner);
      for (const name of nested.ingredients) push(name);
      for (const allergen of nested.contains) {
        if (!contains.includes(allergen)) contains.push(allergen);
      }
    }
  }

  return { ingredients, contains };
}
