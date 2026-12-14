import Link from "next/link";
import type { ActiveSubject } from "@/lib/subjects/active";

/**
 * "Logging for: Dad", shown above every screen that writes.
 *
 * Rendered only when there is something to be confused about -- more than one
 * subject to choose between, or more than one person writing to this one.
 * Solo users, which is most of them at first, never see it.
 *
 * It is deliberately a persistent line rather than something behind a menu.
 * Logging a meal against the wrong person corrupts a clinical record in a way
 * nobody notices for weeks, and the fix has to be visible at the moment of
 * writing, not one tap away.
 */
export function SubjectBanner({ subject }: { subject: ActiveSubject }) {
  if (!subject.isShared && subject.membershipCount <= 1) return null;

  return (
    <div className="mt-4 flex items-baseline justify-between gap-3 rounded-xl bg-white px-4 py-3">
      <p className="text-sm text-ink/70">
        Logging for <span className="font-medium text-ink">{subject.displayName}</span>
        {!subject.canEdit && <span className="ml-2 text-xs text-amber-800">view only</span>}
      </p>
      {subject.membershipCount > 1 && (
        <Link href="/subjects" className="shrink-0 text-xs font-medium underline">
          Change
        </Link>
      )}
    </div>
  );
}

/**
 * The state a brand-new invited account can land in: signed in, but not yet
 * attached to anyone's log. Without this the app renders an empty diary and
 * every write fails with a message about a missing subject, which reads like a
 * bug rather than a setup step.
 */
export function NoSubject() {
  return (
    <div className="mt-10 rounded-2xl border border-dashed border-ink/20 p-8 text-center">
      <p className="text-sm text-ink/70">You&apos;re not set up to log for anyone yet.</p>
      <p className="mt-2 text-xs leading-relaxed text-ink/50">
        Either create a log for the person you&apos;re tracking, or ask whoever set theirs up
        to invite this email address.
      </p>
      <Link
        href="/subjects"
        className="mt-4 inline-block rounded-xl bg-ink px-4 py-3 text-sm font-medium text-cream"
      >
        Set up a log
      </Link>
    </div>
  );
}
