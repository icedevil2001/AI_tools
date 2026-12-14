"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  cancelInvitation,
  createSubject,
  inviteMember,
  revokeMember,
  setActiveSubject,
  updateSubject,
} from "@/app/subjects/actions";
import { browserTimeZone } from "@/lib/time";
import { useMounted } from "@/lib/useMounted";
import type { ActiveSubject, Membership } from "@/lib/subjects/active";
import type { SubjectRole } from "@/lib/supabase/schema.types";

interface Member {
  user_id: string;
  role: SubjectRole;
  expires_at: string | null;
  email: string | null;
}

interface Invitation {
  id: string;
  email: string;
  role: SubjectRole;
  expires_at: string | null;
}

const ROLE_LABEL: Record<SubjectRole, string> = {
  owner: "Owner",
  contributor: "Can add and edit",
  viewer: "View only",
};

export function SubjectsManager({
  currentUserId,
  memberships,
  active,
  members,
  invitations,
}: {
  currentUserId: string | null;
  memberships: Membership[];
  active: ActiveSubject | null;
  members: Member[];
  invitations: Invitation[];
}) {
  const router = useRouter();
  // toLocaleDateString resolves against the runtime's locale and zone, which
  // differ between the server and the phone.
  const mounted = useMounted();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const isOwner = active?.role === "owner";

  /**
   * Every action on this screen follows the same shape, and they all either
   * change what other screens show or need the server's answer to re-render.
   * Wrapping them keeps the busy flag and the error surface in one place
   * instead of six.
   */
  async function run(fn: () => Promise<{ ok: boolean; error?: string }>, success?: string) {
    setBusy(true);
    setMessage(null);
    setNotice(null);
    const result = await fn();
    setBusy(false);
    if (!result.ok) {
      setMessage(result.error ?? "That didn't work.");
      return false;
    }
    if (success) setNotice(success);
    router.refresh();
    return true;
  }

  return (
    <div className="space-y-8">
      {message && (
        <p role="alert" className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {message}
        </p>
      )}
      {notice && (
        <p role="status" className="rounded-xl bg-white px-4 py-3 text-sm text-ink/70">
          {notice}
        </p>
      )}

      {memberships.length > 1 && (
        <section>
          <h2 className="mb-2 text-sm font-medium text-ink">Currently logging for</h2>
          <ul className="space-y-2">
            {memberships.map((m) => {
              const isActive = m.id === active?.id;
              return (
                <li key={m.id}>
                  <button
                    type="button"
                    disabled={busy || isActive}
                    onClick={() => run(() => setActiveSubject({ subjectId: m.id }))}
                    className={[
                      "w-full rounded-xl border px-4 py-3 text-left text-sm disabled:opacity-100",
                      isActive
                        ? "border-ink bg-ink text-cream"
                        : "border-ink/15 bg-white text-ink",
                    ].join(" ")}
                  >
                    <span className="font-medium">{m.displayName}</span>
                    <span className="ml-2 text-xs opacity-70">{ROLE_LABEL[m.role]}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {active && <SubjectDetails active={active} isOwner={isOwner} busy={busy} run={run} />}

      {active && (
        <section>
          <h2 className="mb-2 text-sm font-medium text-ink">
            Who can see {active.displayName}&apos;s log
          </h2>

          <ul className="space-y-2">
            {members.map((m) => (
              <li
                key={m.user_id}
                className="flex items-baseline justify-between gap-3 rounded-xl bg-white px-4 py-3"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm text-ink">
                    {m.email ?? "Someone with no email on file"}
                    {m.user_id === currentUserId && (
                      <span className="ml-2 text-xs text-ink/50">you</span>
                    )}
                  </p>
                  <p className="text-xs text-ink/50">
                    {ROLE_LABEL[m.role]}
                    {mounted && m.expires_at && ` · until ${new Date(m.expires_at).toLocaleDateString()}`}
                  </p>
                </div>
                {isOwner && m.user_id !== currentUserId && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      run(
                        () => revokeMember({ subjectId: active.id, userId: m.user_id }),
                        "Access removed.",
                      )
                    }
                    className="shrink-0 text-xs font-medium text-red-700 underline disabled:opacity-40"
                  >
                    Remove
                  </button>
                )}
              </li>
            ))}

            {invitations.map((i) => (
              <li
                key={i.id}
                className="flex items-baseline justify-between gap-3 rounded-xl border border-dashed border-ink/20 px-4 py-3"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm text-ink/70">{i.email}</p>
                  <p className="text-xs text-ink/50">
                    Invited · {ROLE_LABEL[i.role]} · joins when they sign up
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    run(() => cancelInvitation({ invitationId: i.id }), "Invitation cancelled.")
                  }
                  className="shrink-0 text-xs font-medium underline disabled:opacity-40"
                >
                  Cancel
                </button>
              </li>
            ))}
          </ul>

          {isOwner && <InviteForm subjectId={active.id} busy={busy} run={run} />}
        </section>
      )}

      <CreateForm busy={busy} run={run} hasAny={memberships.length > 0} />
    </div>
  );
}

type Runner = (
  fn: () => Promise<{ ok: boolean; error?: string }>,
  success?: string,
) => Promise<boolean>;

function SubjectDetails({
  active,
  isOwner,
  busy,
  run,
}: {
  active: ActiveSubject;
  isOwner: boolean;
  busy: boolean;
  run: Runner;
}) {
  const [name, setName] = useState(active.displayName);
  const [zone, setZone] = useState(active.timezone);
  // browserTimeZone() reads the runtime's zone, so it differs between the
  // server render and the phone.
  const mounted = useMounted();

  if (!isOwner) return null;

  const changed = name !== active.displayName || zone !== active.timezone;

  return (
    <section>
      <h2 className="mb-2 text-sm font-medium text-ink">This log</h2>
      <div className="space-y-4 rounded-2xl bg-white p-4">
        <label className="block">
          <span className="text-sm font-medium text-ink">Whose log is it?</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={80}
            className="mt-1 w-full rounded-xl border border-ink/15 bg-white px-4 py-3 outline-none focus:border-ink/40"
          />
        </label>

        <label className="block">
          <span className="text-sm font-medium text-ink">Timezone</span>
          <input
            value={zone}
            onChange={(e) => setZone(e.target.value)}
            maxLength={64}
            className="mt-1 w-full rounded-xl border border-ink/15 bg-white px-4 py-3 outline-none focus:border-ink/40"
          />
          {/* Times are shown in this zone for everyone contributing, so that two
              people in different places never disagree about which day a late
              meal happened on. */}
          <span className="mt-1 block text-xs text-ink/50">
            Everyone contributing sees times in this zone.{" "}
            {mounted && zone !== browserTimeZone() && (
              <button
                type="button"
                onClick={() => setZone(browserTimeZone())}
                className="underline"
              >
                Use mine ({browserTimeZone()})
              </button>
            )}
          </span>
        </label>

        <button
          type="button"
          disabled={busy || !changed || name.trim() === ""}
          onClick={() =>
            run(
              () =>
                updateSubject({
                  subjectId: active.id,
                  displayName: name,
                  timeZone: zone,
                }),
              "Saved.",
            )
          }
          className="w-full rounded-xl bg-ink px-4 py-3 text-sm font-medium text-cream disabled:opacity-40"
        >
          Save
        </button>
      </div>
    </section>
  );
}

function InviteForm({
  subjectId,
  busy,
  run,
}: {
  subjectId: string;
  busy: boolean;
  run: Runner;
}) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"contributor" | "viewer">("contributor");
  const [expiresInDays, setExpiresInDays] = useState<number | null>(null);

  return (
    <div className="mt-4 space-y-4 rounded-2xl bg-white p-4">
      <label className="block">
        <span className="text-sm font-medium text-ink">Invite someone</span>
        <input
          type="email"
          inputMode="email"
          autoComplete="off"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="their@email.com"
          className="mt-1 w-full rounded-xl border border-ink/15 bg-white px-4 py-3 outline-none focus:border-ink/40"
        />
      </label>

      <div className="flex gap-2">
        {(["contributor", "viewer"] as const).map((r) => (
          <button
            key={r}
            type="button"
            onClick={() => {
              setRole(r);
              // A doctor's access should lapse on its own; a family member's
              // should not. Defaulting each way is the difference between a
              // share that gets revoked and one that is forgotten about.
              setExpiresInDays(r === "viewer" ? 90 : null);
            }}
            className={[
              "flex-1 rounded-xl border px-3 py-2 text-sm",
              role === r ? "border-ink bg-ink text-cream" : "border-ink/15 bg-white text-ink",
            ].join(" ")}
          >
            {r === "contributor" ? "Can add and edit" : "View only"}
          </button>
        ))}
      </div>

      {role === "viewer" && (
        <label className="block">
          <span className="text-sm text-ink/70">Access ends after</span>
          <select
            value={expiresInDays ?? ""}
            onChange={(e) => setExpiresInDays(e.target.value ? Number(e.target.value) : null)}
            className="mt-1 w-full rounded-xl border border-ink/15 bg-white px-4 py-3 outline-none focus:border-ink/40"
          >
            <option value="30">30 days</option>
            <option value="90">90 days</option>
            <option value="365">A year</option>
            <option value="">No end date</option>
          </select>
        </label>
      )}

      <button
        type="button"
        disabled={busy || email.trim() === ""}
        onClick={async () => {
          const sent = await run(
            () => inviteMember({ subjectId, email: email.trim(), role, expiresInDays }),
            "Invitation sent. They'll get access when they sign in.",
          );
          if (sent) setEmail("");
        }}
        className="w-full rounded-xl bg-ink px-4 py-3 text-sm font-medium text-cream disabled:opacity-40"
      >
        Invite
      </button>
    </div>
  );
}

function CreateForm({
  busy,
  run,
  hasAny,
}: {
  busy: boolean;
  run: Runner;
  hasAny: boolean;
}) {
  const [open, setOpen] = useState(!hasAny);
  const [name, setName] = useState("");

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="w-full text-sm font-medium underline"
      >
        Start a log for someone else
      </button>
    );
  }

  return (
    <section>
      <h2 className="mb-2 text-sm font-medium text-ink">
        {hasAny ? "Start another log" : "Start a log"}
      </h2>
      <div className="space-y-4 rounded-2xl bg-white p-4">
        <label className="block">
          <span className="text-sm font-medium text-ink">Who is it for?</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Dad, or your own name"
            maxLength={80}
            className="mt-1 w-full rounded-xl border border-ink/15 bg-white px-4 py-3 outline-none focus:border-ink/40"
          />
        </label>

        <button
          type="button"
          disabled={busy || name.trim() === ""}
          onClick={async () => {
            const made = await run(
              () => createSubject({ displayName: name.trim(), timeZone: browserTimeZone() }),
              "Log created.",
            );
            if (made) {
              setName("");
              setOpen(false);
            }
          }}
          className="w-full rounded-xl bg-ink px-4 py-3 text-sm font-medium text-cream disabled:opacity-40"
        >
          Create
        </button>
      </div>
    </section>
  );
}
