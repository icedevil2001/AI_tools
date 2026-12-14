import { normalizeIngredient } from "./normalize";

/**
 * Ingredients with a documented reason to pay attention to them.
 *
 * This is the ORANGE flag: general knowledge, the same for everybody, and not a
 * claim about this person. It exists because the additives most worth noticing
 * are the ones nobody recognises -- "E129" means nothing on a packet, and the
 * whole point of reading labels is to surface exactly those.
 *
 * Three rules govern what goes in here, because a flag that overstates its case
 * is worse than no flag at all in a diary meant for a doctor:
 *
 *  1. Every entry names its evidence and how strong it is. "Regulatory" means a
 *     warning is required by law; "mixed" means real studies disagree; there is
 *     no entry without a source.
 *  2. Orange does not mean harmful, and the UI must never say it does. It means
 *     "if you are hunting for a trigger, this one has a paper trail".
 *  3. Anything whose evidence is weaker than "mixed" is left out entirely.
 *     There is no shortage of things the internet dislikes.
 *
 * Deliberately static and checked in, rather than generated. A model asked to
 * decide which additives are concerning will produce a fluent list with no
 * provenance, and this needs to be auditable by the person reading the diary.
 */

export type EvidenceStrength = "regulatory" | "strong" | "mixed";

export interface Concern {
  /** Shown as the headline reason. */
  label: string;
  /** One sentence a non-specialist can act on. */
  detail: string;
  strength: EvidenceStrength;
  source: string;
}

interface ConcernRule extends Concern {
  /** Free-text names, normalised on load, that this concern applies to. */
  names: string[];
}

const RULES: ConcernRule[] = [
  {
    label: "Colouring linked to attention effects",
    detail:
      "One of the six colourings that must legally carry the warning “may have an adverse effect on activity and attention in children” in the UK and EU.",
    strength: "regulatory",
    source: "Regulation (EC) 1333/2008, following McCann et al., The Lancet, 2007",
    names: [
      "e102", "tartrazine",
      "e104", "quinoline yellow",
      "e110", "sunset yellow", "sunset yellow fcf",
      "e122", "carmoisine", "azorubine",
      "e124", "ponceau 4r",
      "e129", "allura red", "allura red ac", "red 40",
    ],
  },
  {
    label: "Preservative used in the same studies",
    detail:
      "Sodium benzoate was part of the additive mixtures in the attention studies behind the colouring warning above.",
    strength: "mixed",
    source: "McCann et al., The Lancet, 2007",
    names: ["e210", "e211", "e212", "e213", "benzoic acid", "sodium benzoate"],
  },
  {
    label: "Sulphites — declarable allergen",
    detail:
      "Must be declared on labels above 10mg/kg. Can provoke wheezing and tightness in people with asthma, and is a recognised trigger for sensitivity reactions.",
    strength: "regulatory",
    source: "UK/EU allergen labelling rules (assimilated Regulation 1169/2011)",
    names: [
      "e220", "e221", "e222", "e223", "e224", "e226", "e227", "e228",
      "sulphite", "sulfite", "sulphur dioxide", "sulfur dioxide",
      "sodium metabisulphite", "sodium metabisulfite", "potassium metabisulphite",
    ],
  },
  {
    label: "Nitrite / nitrate curing salt",
    detail:
      "Used to cure processed meat, which the WHO classifies as carcinogenic to humans. That is a long-term cancer finding rather than anything about same-day symptoms.",
    strength: "strong",
    source: "IARC Monographs Volume 114, 2015",
    names: [
      "e249", "e250", "e251", "e252",
      "sodium nitrite", "potassium nitrite", "sodium nitrate", "potassium nitrate",
    ],
  },
  {
    label: "Free glutamate (MSG)",
    detail:
      "Very commonly reported as a trigger for headache and fogginess, but double-blind trials have largely failed to reproduce it. Included so you can test it yourself rather than because it is established.",
    strength: "mixed",
    source: "EFSA re-evaluation of glutamates, 2017; Obayashi & Nagamura systematic review, 2016",
    names: [
      "e620", "e621", "e622", "e623", "e624", "e625",
      "monosodium glutamate", "msg", "glutamic acid", "yeast extract",
    ],
  },
  {
    label: "Aspartame",
    detail:
      "Classified as possibly carcinogenic in 2023, while the acceptable daily intake was left unchanged. Headache in susceptible individuals is reported but not consistently reproduced.",
    strength: "mixed",
    source: "IARC / JECFA joint assessment, 2023",
    names: ["e951", "aspartame"],
  },
  {
    label: "Carrageenan",
    detail:
      "Laboratory and animal work suggests it can irritate the gut lining; human evidence is limited and contested.",
    strength: "mixed",
    source: "EFSA re-evaluation of carrageenan, 2018",
    names: ["e407", "carrageenan"],
  },
  {
    label: "High in histamine",
    detail:
      "Aged, cured and fermented foods carry high histamine. Worth noting given symptoms of fogginess and flushing after eating, which is the pattern histamine intolerance produces.",
    strength: "mixed",
    source: "Comas-Basté et al., Biomolecules, 2020",
    names: [
      "aged cheese", "blue cheese", "parmesan", "salami", "chorizo", "cured meat",
      "sauerkraut", "kimchi", "soy sauce", "fish sauce", "anchovy", "mackerel",
      "sardine", "tuna", "vinegar", "kombucha", "miso",
    ],
  },
  {
    label: "Tyramine",
    detail:
      "A recognised migraine and headache trigger in susceptible people, found in aged and fermented foods and in yeast extract spreads.",
    strength: "mixed",
    source: "Headache classification literature; NHS migraine trigger guidance",
    names: ["marmite", "bovril", "yeast extract spread", "aged cheddar", "broad bean"],
  },
  {
    label: "Caffeine",
    detail:
      "Directly affects alertness, sleep and heart rate, and withdrawal causes headache and fogginess of its own. Worth tracking simply because it moves the thing being measured.",
    strength: "strong",
    source: "EFSA opinion on caffeine, 2015",
    names: ["caffeine", "coffee", "espresso", "energy drink", "cola"],
  },
  {
    label: "Alcohol",
    detail:
      "Impairs concentration and sleep quality for hours afterwards, and is one of the most common confounders when trying to attribute next-day fogginess to food.",
    strength: "strong",
    source: "NHS guidance on alcohol and sleep",
    names: ["alcohol", "beer", "wine", "red wine", "white wine", "spirit", "whisky", "vodka", "cider"],
  },
];

/**
 * Built once at module load. The keys are normalised, so "Sunset Yellow FCF"
 * typed by hand and "sunset yellow" read off a packet resolve to the same rule
 * -- the same canonicalisation the ingredient dictionary uses.
 */
const BY_NORMALIZED = new Map<string, Concern>();

for (const rule of RULES) {
  const { names, ...concern } = rule;
  for (const name of names) {
    const key = normalizeIngredient(name);
    if (key && !BY_NORMALIZED.has(key)) BY_NORMALIZED.set(key, concern);
  }
}

/** The documented concern for an ingredient name, if there is one. */
export function getConcern(name: string): Concern | null {
  const key = normalizeIngredient(name);
  if (!key) return null;
  return BY_NORMALIZED.get(key) ?? null;
}

export const EVIDENCE_LABEL: Record<EvidenceStrength, string> = {
  regulatory: "Warning required by law",
  strong: "Well established",
  mixed: "Studies disagree",
};
