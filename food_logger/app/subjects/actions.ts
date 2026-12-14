"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { SUBJECT_COOKIE, getMemberships } from "@/lib/subjects/active";

/**
 * Switch which subject the app is acting on.
 *
 * The membership check is what makes the cookie safe to trust downstream: it is
 * only ever set to a subject the database has already confirmed this user
 * belongs to. Everything that reads it can then treat it as a preference rather
 * than as an authorization claim.
 */
const SetActiveSchema = z.object({ subjectId: z.string().uuid() });

export async function setActiveSubject(input: z.input<typeof SetActiveSchema>) {
  const parsed = SetActiveSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid request." };

  const supabase = await createClient();
  const memberships = await getMemberships(supabase);

  if (!memberships.some((m) => m.id === parsed.data.subjectId)) {
    return { ok: false, error: "You don't have access to that log." };
  }

  const store = await cookies();
  store.set(SUBJECT_COOKIE, parsed.data.subjectId, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    // A year. Losing the preference is harmless -- it falls back to the first
    // membership -- but re-picking on every visit would be a daily annoyance
    // for the one case this feature exists for.
    maxAge: 60 * 60 * 24 * 365,
  });

  revalidatePath("/", "layout");
  return { ok: true };
}

const CreateSubjectSchema = z.object({
  displayName: z.string().min(1).max(80),
  timeZone: z.string().min(1).max(64),
});

/**
 * Create a log for someone, and make the caller its owner.
 *
 * Goes through the `create_subject` RPC rather than inserting directly:
 * `foodlog.subjects` has no insert policy, because any policy loose enough to
 * let a client write its own first membership row would let anyone join any
 * subject.
 */
export async function createSubject(input: z.input<typeof CreateSubjectSchema>) {
  const parsed = CreateSubjectSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues.map((i) => i.message).join("; ") };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Not signed in." };

  const { data, error } = await supabase.rpc("create_subject", {
    p_display_name: parsed.data.displayName,
    p_timezone: parsed.data.timeZone,
  });

  if (error) return { ok: false, error: error.message };

  const store = await cookies();
  store.set(SUBJECT_COOKIE, data as string, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });

  revalidatePath("/", "layout");
  return { ok: true, subjectId: data as string };
}

const InviteSchema = z.object({
  subjectId: z.string().uuid(),
  email: z.string().email().max(200),
  role: z.enum(["contributor", "viewer"]),
  /** Days until the access lapses. Null for indefinite. */
  expiresInDays: z.number().int().min(1).max(365).nullable().optional(),
});

/**
 * Give someone access by email address.
 *
 * If they already have an account they are added immediately; if not, the
 * invitation waits and is claimed when they sign up. The caller cannot tell
 * which happened -- reporting it would make this an oracle for whether a given
 * address has an account here.
 *
 * `owner` is deliberately not offerable from the UI. Promoting someone to owner
 * is rare, irreversible by them, and worth doing deliberately rather than from
 * a dropdown next to "invite".
 */
export async function inviteMember(input: z.input<typeof InviteSchema>) {
  const parsed = InviteSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues.map((i) => i.message).join("; ") };
  }

  const supabase = await createClient();
  const { subjectId, email, role, expiresInDays } = parsed.data;

  const expiresAt = expiresInDays
    ? new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000).toISOString()
    : null;

  const { error } = await supabase.rpc("invite_member", {
    p_subject: subjectId,
    p_email: email,
    p_role: role,
    p_expires_at: expiresAt,
  });

  if (error) return { ok: false, error: error.message };

  revalidatePath("/subjects");
  return { ok: true };
}

const RevokeSchema = z.object({
  subjectId: z.string().uuid(),
  userId: z.string().uuid(),
});

export async function revokeMember(input: z.input<typeof RevokeSchema>) {
  const parsed = RevokeSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid request." };

  const supabase = await createClient();
  const { error } = await supabase
    .from("subject_members")
    .delete()
    .eq("subject_id", parsed.data.subjectId)
    .eq("user_id", parsed.data.userId);

  // The database refuses to remove the last owner. Surface that as a sentence
  // rather than the raw constraint message.
  if (error) {
    return {
      ok: false,
      error: error.message.includes("at least one owner")
        ? "A log always needs at least one owner. Make someone else an owner first."
        : error.message,
    };
  }

  revalidatePath("/subjects");
  return { ok: true };
}

const CancelInvitationSchema = z.object({ invitationId: z.string().uuid() });

export async function cancelInvitation(input: z.input<typeof CancelInvitationSchema>) {
  const parsed = CancelInvitationSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid request." };

  const supabase = await createClient();
  const { error } = await supabase
    .from("subject_invitations")
    .delete()
    .eq("id", parsed.data.invitationId);

  if (error) return { ok: false, error: error.message };

  revalidatePath("/subjects");
  return { ok: true };
}

const RenameSchema = z.object({
  subjectId: z.string().uuid(),
  displayName: z.string().min(1).max(80),
  timeZone: z.string().min(1).max(64),
});

export async function updateSubject(input: z.input<typeof RenameSchema>) {
  const parsed = RenameSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues.map((i) => i.message).join("; ") };
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from("subjects")
    .update({
      display_name: parsed.data.displayName.trim(),
      timezone: parsed.data.timeZone,
    })
    .eq("id", parsed.data.subjectId);

  if (error) return { ok: false, error: error.message };

  revalidatePath("/", "layout");
  return { ok: true };
}
