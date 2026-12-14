/**
 * Hand-written types for the `foodlog` schema.
 *
 * These live here rather than in `database.types.ts` because that path is the
 * output target of `npm run db:types`, which overwrites the whole file. Every
 * type below carries semantics the generator cannot know -- which columns are
 * null when, and what a derived interval does and does not claim -- so keeping
 * them on the generator's path meant one `db:types` run silently deleted them
 * and broke seven importers.
 *
 * Once the Supabase CLI is linked and `db:types` has produced
 * `database.types.ts`, the table interfaces here can be narrowed to aliases of
 * the generated rows. The view and join shapes should stay hand-written: their
 * doc comments are the only place the null-semantics are recorded.
 */

export type IngredientSource = "ai" | "manual";

/**
 * What sort of intake an entry records. Everything lives in one table so the
 * timeline and the derived gaps stay a single ordered sequence -- a coffee
 * between two meals genuinely does shorten the gap.
 */
export type EntryKind = "meal" | "drink" | "snack" | "supplement";

/** Display preference only -- glucose is always stored as mmol/L. */
export type GlucoseUnit = "mmol_l" | "mg_dl";

/** Which model path produced an audit row. */
export type ExtractionKind = "meal_photo" | "label_photo" | "voice";

/**
 * owner       -- manages members and the subject itself.
 * contributor -- logs and edits, cannot invite or remove anyone.
 * viewer      -- reads everything, writes nothing. The doctor share.
 */
export type SubjectRole = "owner" | "contributor" | "viewer";

export interface Profile {
  id: string;
  /** Copied from auth.users, which the client cannot read. */
  email: string | null;
  /** This account's display preference, NOT the subject's zone. */
  timezone: string;
  glucose_unit: GlucoseUnit;
  created_at: string;
}

/** The person the log is about, who need not be any of the people writing it. */
export interface Subject {
  id: string;
  display_name: string;
  /** Governs day boundaries for the shared timeline. */
  timezone: string;
  created_by: string | null;
  created_at: string;
}

export interface SubjectMember {
  subject_id: string;
  user_id: string;
  role: SubjectRole;
  /** Null means the membership does not expire. A past value acts as no access. */
  expires_at: string | null;
  invited_by: string | null;
  created_at: string;
}

export interface SubjectInvitation {
  id: string;
  subject_id: string;
  email: string;
  role: SubjectRole;
  expires_at: string | null;
  invited_by: string | null;
  accepted_at: string | null;
  accepted_by: string | null;
  created_at: string;
}

export interface Meal {
  id: string;
  /** Whose body. Every derived interval is computed along this axis. */
  subject_id: string;
  /**
   * Who typed it in -- attribution, never authorization. Null when the row came
   * from a backfill or from an account that has since been deleted.
   */
  recorded_by: string | null;
  eaten_at: string;
  kind: EntryKind;
  photo_path: string | null;
  portion_size: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

/** foodlog.v_meals -- Meal plus the gap to the preceding meal. */
export interface MealWithTiming extends Meal {
  previous_meal_at: string | null;
  /** Null for the very first meal logged. Render as "--", never as 0. */
  minutes_since_previous_meal: number | null;
}

export interface Ingredient {
  id: string;
  name: string;
  normalized_name: string;
  category: string | null;
  created_at: string;
}

export interface MealIngredient {
  meal_id: string;
  ingredient_id: string;
  source: IngredientSource;
  /** Only ever set when source is "ai"; a DB constraint enforces this. */
  confidence: number | null;
  quantity_note: string | null;
  created_at: string;
}

export interface Episode {
  id: string;
  subject_id: string;
  /** Who reported it, which is not always the person it happened to. */
  recorded_by: string | null;
  started_at: string;
  /** Null means still ongoing. */
  ended_at: string | null;
  symptoms: string[];
  severity: number | null;
  notes: string | null;
  /** Blood glucose in mmol/L. Converted at the UI boundary, never in storage. */
  glucose_mmol_l: number | null;
  pulse_bpm: number | null;
  bp_systolic: number | null;
  bp_diastolic: number | null;
  created_at: string;
  updated_at: string;
}

/** foodlog.v_episodes -- Episode plus derived intervals. */
export interface EpisodeWithTiming extends Episode {
  /** Null while ongoing -- deliberately not a running clock. */
  duration_minutes: number | null;
  is_ongoing: boolean;
  previous_episode_at: string | null;
  minutes_since_previous_episode: number | null;
  last_meal_at: string | null;
  /**
   * Postprandial latency. Null when no meal precedes the episode. This is a
   * time relationship, not a causal claim.
   */
  minutes_since_last_meal: number | null;
}

export interface AiExtraction {
  id: string;
  meal_id: string;
  kind: ExtractionKind;
  model: string;
  raw: unknown;
  created_at: string;
}

/**
 * The non-food variables that also cause these symptoms.
 *
 * Every measure is nullable: a partial check-in is worth far more than an
 * abandoned one, and the form is built to be finishable in under a minute.
 */
export interface DailyContext {
  id: string;
  subject_id: string;
  recorded_by: string | null;
  /** Calendar date in the SUBJECT's timezone. */
  on_date: string;
  sleep_hours: number | null;
  /** 1 (terrible) to 5 (excellent). */
  sleep_quality: number | null;
  /** 1 (calm) to 5 (very stressed). */
  stress: number | null;
  alcohol_units: number | null;
  caffeine_servings: number | null;
  exercise_minutes: number | null;
  unwell: boolean | null;
  medications: string[];
  /** 1 (barely drank) to 5 (plenty). */
  hydration: number | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

/** A meal joined with its ingredients, as the history and review screens use it. */
export interface MealWithIngredients extends MealWithTiming {
  ingredients: Array<
    Pick<MealIngredient, "source" | "confidence" | "quantity_note"> & {
      ingredient: Pick<Ingredient, "id" | "name" | "normalized_name">;
    }
  >;
}
