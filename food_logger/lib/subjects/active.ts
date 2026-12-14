import { cache } from "react";
import { cookies } from "next/headers";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getViewerTimeZone } from "@/lib/profile";
import { DEFAULT_TIME_ZONE } from "@/lib/time";
import type { SubjectRole } from "@/lib/supabase/schema.types";

/**
 * Which subject the current request is acting on.
 *
 * The cookie is a *preference*, not a credential. It can only ever select
 * among the memberships the database already returned for this user, so a
 * forged value selects nothing and falls through to the default. RLS remains
 * the thing that decides what is readable; this only decides which of several
 * readable timelines the screen is showing.
 *
 * Every page and every server action goes through here. Skipping it and
 * relying on RLS alone looks like it works and is wrong the moment somebody
 * belongs to two subjects: the query returns the union, and the screen renders
 * two people's meals interleaved into one plausible-looking timeline that
 * describes nobody.
 */

export const SUBJECT_COOKIE = "foodlog.subject";

export interface Membership {
  /** The subject's id. There is no separate membership id -- the key is the pair. */
  id: string;
  displayName: string;
  timezone: string;
  role: SubjectRole;
}

export interface ActiveSubject extends Membership {
  /** True when more than one person can see this subject's log. */
  isShared: boolean;
  /** How many subjects this user can act on at all. */
  membershipCount: number;
  /** Viewers (the doctor share) can read everything and write nothing. */
  canEdit: boolean;
}

interface MembershipRow {
  subject_id: string;
  role: SubjectRole;
  subjects: { display_name: string; timezone: string } | null;
}

/**
 * Every subject this user can act on, oldest first.
 *
 * The `user_id` filter is required, not defensive: `subject_members_select_member`
 * deliberately exposes *all* members of a subject you belong to, so that the
 * member list can be rendered. Without the filter this would also return the
 * other members' rows.
 */
export const getMemberships = cache(async (
  supabase: SupabaseClient,
): Promise<Membership[]> => {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return [];

  const { data } = await supabase
    .from("subject_members")
    .select("subject_id, role, subjects(display_name, timezone)")
    .eq("user_id", user.id)
    .order("created_at", { ascending: true });

  return ((data as MembershipRow[] | null) ?? [])
    .filter((row) => row.subjects !== null)
    .map((row) => ({
      id: row.subject_id,
      displayName: row.subjects!.display_name,
      timezone: row.subjects!.timezone,
      role: row.role,
    }));
});

/**
 * Memoised for the duration of one request.
 *
 * A single page render used to resolve this three or four times -- the page
 * itself, then whatever it rendered, then any helper that needed the timezone --
 * and each resolution cost an `auth.getUser()` round trip plus two queries. With
 * the database in London and the functions previously running in Virginia, that
 * was most of a second of pure network latency per navigation.
 *
 * React's `cache` keys on the arguments, so passing the same client instance
 * through a render collapses all of those into one.
 */
export const getActiveSubject = cache(async (
  supabase: SupabaseClient,
): Promise<ActiveSubject | null> => {
  const memberships = await getMemberships(supabase);
  if (memberships.length === 0) return null;

  const store = await cookies();
  const preferred = store.get(SUBJECT_COOKIE)?.value;

  const chosen =
    memberships.find((m) => m.id === preferred) ?? memberships[0];

  const { count } = await supabase
    .from("subject_members")
    .select("*", { count: "exact", head: true })
    .eq("subject_id", chosen.id);

  // 'UTC' on a subject means "never set" -- handle_new_user creates subjects
  // server-side, where the browser's zone is unknowable. Until an owner opens
  // the app and syncTimeZone fills it in, fall back to this viewer's own zone,
  // which is a far better guess than UTC and is what a contributor abroad
  // should see anyway.
  const timezone =
    chosen.timezone !== DEFAULT_TIME_ZONE
      ? chosen.timezone
      : await getViewerTimeZone(supabase);

  return {
    ...chosen,
    timezone,
    isShared: (count ?? 1) > 1,
    membershipCount: memberships.length,
    canEdit: chosen.role === "owner" || chosen.role === "contributor",
  };
});

/**
 * The active subject, or an error sentence suitable for returning straight from
 * a server action.
 *
 * Actions need three different failure messages -- not signed in, no subject at
 * all, read-only access -- and getting them from one place keeps the wording
 * consistent and stops a caller forgetting the viewer case. RLS would reject a
 * viewer's write anyway, but as an opaque Postgres error rather than a sentence.
 */
export async function requireEditableSubject(
  supabase: SupabaseClient,
): Promise<{ ok: true; subject: ActiveSubject } | { ok: false; error: string }> {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Not signed in." };

  const subject = await getActiveSubject(supabase);
  if (!subject) {
    return { ok: false, error: "No one is set up to log for yet." };
  }
  if (!subject.canEdit) {
    return {
      ok: false,
      error: `You have view-only access to ${subject.displayName}'s log.`,
    };
  }

  return { ok: true, subject };
}
