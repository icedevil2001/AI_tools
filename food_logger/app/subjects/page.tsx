import Link from "next/link";
import { NavBar } from "@/components/NavBar";
import { ReminderToggle } from "@/components/ReminderToggle";
import { SubjectsManager } from "@/components/SubjectsManager";
import { createClient } from "@/lib/supabase/server";
import { getActiveSubject, getMemberships } from "@/lib/subjects/active";
import type { SubjectRole } from "@/lib/supabase/schema.types";

export const dynamic = "force-dynamic";

interface MemberRow {
  user_id: string;
  role: SubjectRole;
  expires_at: string | null;
}

interface InvitationRow {
  id: string;
  email: string;
  role: SubjectRole;
  expires_at: string | null;
}

export default async function SubjectsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const [memberships, active] = await Promise.all([
    getMemberships(supabase),
    getActiveSubject(supabase),
  ]);

  // Members and their email addresses are fetched as two queries rather than
  // one embed. subject_members has no foreign key to profiles -- both point at
  // auth.users instead -- so PostgREST has no relationship to infer, and the
  // history screen already sets the precedent of joining in application code.
  let members: Array<MemberRow & { email: string | null }> = [];
  let invitations: InvitationRow[] = [];

  if (active) {
    const [{ data: memberRows }, { data: inviteRows }] = await Promise.all([
      supabase
        .from("subject_members")
        .select("user_id, role, expires_at")
        .eq("subject_id", active.id)
        .order("created_at", { ascending: true }),
      // Only owners can read invitations; for everyone else this comes back
      // empty, which is the correct thing to render.
      supabase
        .from("subject_invitations")
        .select("id, email, role, expires_at")
        .eq("subject_id", active.id)
        .is("accepted_at", null),
    ]);

    const rows = (memberRows as MemberRow[] | null) ?? [];
    const ids = rows.map((r) => r.user_id);

    const { data: profiles } = ids.length
      ? await supabase.from("profiles").select("id, email").in("id", ids)
      : { data: [] as Array<{ id: string; email: string | null }> };

    const emailById = new Map(
      ((profiles as Array<{ id: string; email: string | null }> | null) ?? []).map((p) => [
        p.id,
        p.email,
      ]),
    );

    members = rows.map((r) => ({ ...r, email: emailById.get(r.user_id) ?? null }));
    invitations = (inviteRows as InvitationRow[] | null) ?? [];
  }

  return (
    <main className="mx-auto w-full max-w-md px-5 pb-28 pt-8">
      <Link href="/history" className="text-sm text-ink/60 underline">
        ← Back
      </Link>
      <h1 className="mt-3 text-xl font-semibold text-ink">Who you&apos;re logging for</h1>
      <p className="mt-1 text-sm text-ink/60">
        A log belongs to the person it&apos;s about, not to an account. Several people can add
        to the same one.
      </p>

      <div className="mt-6">
        <SubjectsManager
          currentUserId={user?.id ?? null}
          memberships={memberships}
          active={active}
          members={members}
          invitations={invitations}
        />
      </div>

      {/* Lives here rather than on /log: it is a setting, and the log screen is
          for logging. */}
      <div className="mt-8">
        <ReminderToggle />
      </div>

      <NavBar />
    </main>
  );
}
