import type { SupabaseClient } from "@supabase/supabase-js";
import type { EntryKind } from "@/lib/supabase/schema.types";

export interface MealTemplate {
  names: string[];
  timesLogged: number;
  lastEatenAt: string;
}

interface TemplateRow {
  subject_id: string;
  kind: EntryKind;
  ingredient_ids: string[];
  times_logged: number;
  last_eaten_at: string;
}

/**
 * The handful of meals this subject actually repeats, most frequent first.
 *
 * The grouping happens here rather than in the view because Postgres cannot
 * group by an aggregate in a single pass -- `v_meal_templates` emits one row
 * per meal with its ingredient id set, and collapsing identical sets is a
 * cheap pass over at most a few hundred rows.
 *
 * Identity is the sorted set of ingredient ids. Those ids are already canonical
 * (both write paths resolve through `normalizeIngredient`), so porridge logged
 * as "Porridge" one morning and "porridge oats" the next collapses to one
 * suggestion instead of two near-identical ones.
 */
export async function getMealTemplates(
  supabase: SupabaseClient,
  subjectId: string,
  limit = 6,
): Promise<MealTemplate[]> {
  const { data } = await supabase
    .from("v_meal_templates")
    .select("*")
    .eq("subject_id", subjectId)
    .eq("kind", "meal");

  const rows = (data as TemplateRow[] | null) ?? [];
  if (rows.length === 0) return [];

  const bySignature = new Map<
    string,
    { ids: string[]; timesLogged: number; lastEatenAt: string }
  >();

  for (const row of rows) {
    const ids = [...row.ingredient_ids].sort();
    const key = ids.join("|");
    const existing = bySignature.get(key);
    if (existing) {
      existing.timesLogged += 1;
      if (row.last_eaten_at > existing.lastEatenAt) existing.lastEatenAt = row.last_eaten_at;
    } else {
      bySignature.set(key, { ids, timesLogged: 1, lastEatenAt: row.last_eaten_at });
    }
  }

  // Something logged once is not a habit, and offering it back as a shortcut
  // fills the screen with noise that has to be read before it can be dismissed.
  const candidates = [...bySignature.values()]
    .filter((c) => c.timesLogged > 1)
    .sort((a, b) =>
      b.timesLogged !== a.timesLogged
        ? b.timesLogged - a.timesLogged
        : b.lastEatenAt.localeCompare(a.lastEatenAt),
    )
    .slice(0, limit);

  if (candidates.length === 0) return [];

  const allIds = [...new Set(candidates.flatMap((c) => c.ids))];
  const { data: ingredientRows } = await supabase
    .from("ingredients")
    .select("id, name")
    .in("id", allIds);

  const nameById = new Map(
    ((ingredientRows as Array<{ id: string; name: string }> | null) ?? []).map((i) => [
      i.id,
      i.name,
    ]),
  );

  return candidates
    .map((c) => ({
      names: c.ids.map((id) => nameById.get(id)).filter((n): n is string => Boolean(n)),
      timesLogged: c.timesLogged,
      lastEatenAt: c.lastEatenAt,
    }))
    // An ingredient deleted from the dictionary would leave a template with
    // fewer names than ids; showing a partial meal as a shortcut would log
    // something the person did not eat.
    .filter((t) => t.names.length > 0);
}
