/**
 * One food, one name.
 *
 * Ingredients arrive from three places -- a model reading a plate, a model
 * reading a packet, and a web lookup -- and each of them faithfully reports
 * whatever the source said. Labels are legally obliged to use particular
 * chemical names, manufacturers vary, and American and British packaging spell
 * things differently. So a real diary ends up holding "Niacin", "nicotinamide"
 * and "Vitamin B3" as three separate ingredients, each with a third of the
 * exposure count that one of them should have had.
 *
 * That is not a tidiness problem. Every count the analysis produces is per
 * ingredient row, so one food split three ways becomes three findings too weak
 * to notice instead of one strong enough to matter.
 *
 * The canonical form is the name a person would actually say. "Vitamin B3" is
 * more use to a family reading their own diary than "nicotinamide", even though
 * the packet says the latter.
 *
 * Keys and values are both in NORMALIZED form (see normalize.ts) -- lower case,
 * singular, punctuation stripped -- because that is what they are matched
 * against.
 */

export interface Synonym {
  /** The normalized form to store instead. */
  canonical: string;
  /** How it should read on screen. */
  display: string;
}

/**
 * [aliases, canonical key, display name].
 *
 * The canonical key is written out rather than derived from the display name,
 * because deriving it silently produced keys the normalizer can never generate:
 * "Bicarbonate of soda" loses its stopword and becomes "bicarbonate soda", so a
 * derived key of "bicarbonate of soda" would never be matched by anything.
 */
const RAW: Array<[string[], string, string]> = [
  // --- Vitamins, which labels name chemically and people name numerically ---
  [["retinyl acetate", "retinyl palmitate", "retinol"], "vitamin a", "Vitamin A"],
  [["thiamin", "thiamine", "thiamin hydrochloride", "thiamine hydrochloride", "thiamin b1", "vitamin b1"], "vitamin b1", "Vitamin B1"],
  [["riboflavin", "riboflavin b2", "vitamin b2"], "vitamin b2", "Vitamin B2"],
  [["niacin", "nicotinamide", "niacinamide", "nicotinic acid", "vitamin b3"], "vitamin b3", "Vitamin B3"],
  [["calcium d pantothenate", "pantothenic acid", "vitamin b5"], "vitamin b5", "Vitamin B5"],
  [["pyridoxine hydrochloride", "pyridoxine", "vitamin b6"], "vitamin b6", "Vitamin B6"],
  [["d biotin", "biotin", "vitamin b7"], "biotin", "Biotin"],
  [["pteroylmonoglutamic acid", "folic acid", "folate", "vitamin b9"], "folic acid", "Folic acid"],
  [["cyanocobalamin", "vitamin b12"], "vitamin b12", "Vitamin B12"],
  [["l ascorbic acid", "ascorbic acid", "vitamin c"], "vitamin c", "Vitamin C"],
  [["cholecalciferol", "ergocalciferol", "vitamin d", "vitamin d3"], "vitamin d", "Vitamin D"],
  [["dl tocopheryl acetate", "tocopheryl acetate", "tocopherol", "vitamin e tocopherol", "vitamin e"], "vitamin e", "Vitamin E"],
  [["phytomenadione", "phylloquinone", "vitamin k"], "vitamin k", "Vitamin K"],

  // --- Minerals under their salt names ---
  [["sodium chloride"], "salt", "Salt"],
  [["ferrous lactate", "ferrous sulphate", "ferrous fumarate", "iron"], "iron", "Iron"],
  [["zinc sulphate", "zinc oxide", "zinc"], "zinc", "Zinc"],
  [["potassium iodide", "iodine"], "iodine", "Iodine"],
  [["sodium selenite", "selenium"], "selenium", "Selenium"],
  [["copper gluconate", "copper sulphate", "copper"], "copper", "Copper"],
  [["manganese sulphate", "manganese"], "manganese", "Manganese"],
  [["chromium chloride", "chromium"], "chromium", "Chromium"],

  // --- American spellings and wordings on imported packaging ---
  [
    [
      "natural flavour", "natural flavor", "artificial flavour", "artificial flavor",
      "flavour", "flavor", "flavoring",
    ],
    "flavouring",
    "Flavouring",
  ],
  [["color", "coloring", "colouring", "colour"], "colouring", "Colouring"],
  [["fiber", "dietary fibre", "dietary fiber", "fibre"], "fibre", "Fibre"],
  [["sulfite", "sulphite"], "sulphite", "Sulphites"],
  [["confectioner sugar", "powdered sugar", "icing sugar"], "icing sugar", "Icing sugar"],
  [["cilantro", "coriander leaf"], "coriander", "Coriander"],
  [["eggplant", "aubergine"], "aubergine", "Aubergine"],
  [["zucchini", "courgette"], "courgette", "Courgette"],
  [["garbanzo bean", "chickpea"], "chickpea", "Chickpea"],
  [["scallion", "green onion", "spring onion"], "spring onion", "Spring onion"],
  [["arugula", "rocket"], "rocket", "Rocket"],
  [["shrimp", "prawn"], "prawn", "Prawn"],
  [["molasses", "black treacle"], "treacle", "Treacle"],

  // --- The same additive written several ways ---
  [["soy lecithin", "soya lecithin", "lecithin"], "soy lecithin", "Soy lecithin"],
  [["monosodium glutamate", "msg", "e621"], "monosodium glutamate", "Monosodium glutamate"],
  [["sodium bicarbonate", "bicarbonate of soda", "baking soda"], "bicarbonate soda", "Bicarbonate of soda"],
];

const BY_KEY = new Map<string, Synonym>();

for (const [names, canonical, display] of RAW) {
  for (const name of names) {
    if (name === canonical) continue;
    BY_KEY.set(name, { canonical, display });
  }
}

/** The canonical form for an already-normalized key, if it has one. */
export function resolveSynonym(normalized: string): Synonym | null {
  return BY_KEY.get(normalized) ?? null;
}

/** Canonical key -> display name, for rendering a merged ingredient. */
const DISPLAY_BY_CANONICAL = new Map(RAW.map(([, canonical, display]) => [canonical, display]));

export function displayForCanonical(canonical: string): string | null {
  return DISPLAY_BY_CANONICAL.get(canonical) ?? null;
}

/** Every mapping, for the one-off database merge and for tests. */
export function allSynonyms(): Array<{ from: string; canonical: string; display: string }> {
  return [...BY_KEY.entries()].map(([from, s]) => ({
    from,
    canonical: s.canonical,
    display: s.display,
  }));
}
