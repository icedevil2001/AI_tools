import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeIngredient } from "./normalize";
import { getConcern, type Concern } from "./concerns";

/**
 * The two flags an ingredient can carry, and the rules for earning them.
 *
 * red    -- this subject has eaten it before an episode, more than once.
 * orange -- there is documented general concern about it (see concerns.ts).
 *
 * Red outranks orange when both apply: the person's own history is the more
 * specific evidence, and stacking two colours on one chip communicates nothing.
 */

export interface PersonalHistory {
  exposures: number;
  followedByEpisode: number;
  lastFollowedAt: string | null;
}

export interface IngredientFlag {
  level: "red" | "orange";
  label: string;
  detail: string;
  /** Present on red flags: the counts behind the claim. */
  history?: PersonalHistory;
  /** Present on orange flags. */
  concern?: Concern;
}

/**
 * How much personal history is needed before an ingredient turns red.
 *
 * Deliberately conservative, and deliberately in one place so it can be raised
 * as the diary fills up. With a handful of meals logged, *everything* eaten
 * before the first episode has followed an episode 100% of the time, and
 * colouring a dozen ordinary foods red would train someone to ignore the
 * colour entirely -- the one outcome that makes the feature worse than absent.
 *
 * Two co-occurrences is the floor because one is a coincidence by definition.
 * The proportion floor stops staples qualifying: bread eaten at 30 meals and
 * present before 2 episodes is not a signal, it is just bread.
 */
export const RED_MIN_OCCURRENCES = 2;
export const RED_MIN_PROPORTION = 0.5;

export function qualifiesAsRed(history: PersonalHistory): boolean {
  if (history.followedByEpisode < RED_MIN_OCCURRENCES) return false;
  if (history.exposures === 0) return false;
  return history.followedByEpisode / history.exposures >= RED_MIN_PROPORTION;
}

interface HistoryRow {
  ingredient_id: string;
  exposures: number;
  followed_by_episode: number;
  last_followed_at: string | null;
}

/**
 * Personal history for every ingredient this subject has ever eaten, keyed by
 * normalized name so it can be matched against chips that are not yet saved.
 *
 * Fetched once per page rather than per chip: the whole map is a few dozen rows
 * even after months of logging, and a per-chip lookup would mean a round trip
 * every time somebody typed a letter.
 */
export async function getIngredientHistory(
  supabase: SupabaseClient,
  subjectId: string,
): Promise<Record<string, PersonalHistory>> {
  const { data } = await supabase
    .from("v_ingredient_history")
    .select("ingredient_id, exposures, followed_by_episode, last_followed_at")
    .eq("subject_id", subjectId);

  const rows = (data as HistoryRow[] | null) ?? [];
  if (rows.length === 0) return {};

  const { data: names } = await supabase
    .from("ingredients")
    .select("id, normalized_name")
    .in(
      "id",
      rows.map((r) => r.ingredient_id),
    );

  const nameById = new Map(
    ((names as Array<{ id: string; normalized_name: string }> | null) ?? []).map((i) => [
      i.id,
      i.normalized_name,
    ]),
  );

  const out: Record<string, PersonalHistory> = {};
  for (const row of rows) {
    const key = nameById.get(row.ingredient_id);
    if (!key) continue;
    out[key] = {
      exposures: row.exposures,
      followedByEpisode: row.followed_by_episode,
      lastFollowedAt: row.last_followed_at,
    };
  }
  return out;
}

/**
 * Resolve the flag for one ingredient name, if it has earned one.
 *
 * Pure and synchronous so it can run on a chip that has not been saved yet --
 * the warning is most useful *before* the meal is recorded, not afterwards.
 */
export function flagFor(
  name: string,
  history: Record<string, PersonalHistory>,
): IngredientFlag | null {
  const key = normalizeIngredient(name);
  if (!key) return null;

  const personal = history[key];
  if (personal && qualifiesAsRed(personal)) {
    return {
      level: "red",
      label: "Preceded an episode before",
      // The denominator is in the label itself, not tucked away, because
      // "3 times" alone invites a conclusion that "3 of 4 times" does not.
      detail: `Eaten ${personal.exposures} ${
        personal.exposures === 1 ? "time" : "times"
      }, and an episode followed within 6 hours on ${personal.followedByEpisode} of them.`,
      history: personal,
    };
  }

  const concern = getConcern(name);
  if (concern) {
    return {
      level: "orange",
      label: concern.label,
      detail: concern.detail,
      concern,
    };
  }

  return null;
}
