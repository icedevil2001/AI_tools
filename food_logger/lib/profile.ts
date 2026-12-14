import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { DEFAULT_TIME_ZONE } from "./time";
import type { GlucoseUnit } from "./supabase/schema.types";

/**
 * The zone every server-rendered timestamp should be formatted in.
 *
 * No `user_id` filter: RLS restricts `profiles` to the signed-in user's own
 * row, the same convention the other read paths follow.
 *
 * Falls back to UTC rather than to the server's zone. A wrong-but-declared zone
 * is recoverable -- the user can see it is wrong and fix it -- whereas silently
 * inheriting whatever zone the deployment happens to run in produces times that
 * look right locally and are wrong in production.
 */
export const getViewerTimeZone = cache(async (supabase: SupabaseClient): Promise<string> => {
  const { data } = await supabase.from("profiles").select("timezone").maybeSingle();
  return isValidTimeZone(data?.timezone) ? (data!.timezone as string) : DEFAULT_TIME_ZONE;
});

/**
 * Whether a string is an IANA zone this runtime recognises.
 *
 * `Intl.DateTimeFormat` throws a RangeError on an unknown zone, which would
 * otherwise surface as a 500 on the history page long after the bad value was
 * written.
 */
export function isValidTimeZone(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0) return false;
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/**
 * Which glucose unit to render readings in.
 *
 * A per-account display preference, not a property of the subject: two people
 * logging for the same person can each read the units they are used to, and the
 * stored value is mmol/L either way.
 */
export const getGlucoseUnit = cache(async (supabase: SupabaseClient): Promise<GlucoseUnit> => {
  const { data } = await supabase.from("profiles").select("glucose_unit").maybeSingle();
  return data?.glucose_unit === "mg_dl" ? "mg_dl" : "mmol_l";
});
