import { NextResponse } from "next/server";
import webpush from "web-push";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { serverEnv } from "@/lib/supabase/env";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Send the reminders that are due right now.
 *
 * Invoked by the Vercel cron in vercel.json, every 15 minutes. Runs with the
 * service role, because it has to read across every subject to decide who to
 * prompt -- there is no signed-in user in a cron request for RLS to scope to.
 *
 * The window is deliberately wider than the cron interval is precise: a
 * reminder at 13:07 instead of 13:00 is fine, a reminder missed entirely
 * because the schedule slipped by a minute is not.
 */
const WINDOW_MINUTES = 15;

/** How long after a reminder time a meal still counts as "logged for that one". */
const RECENT_MEAL_MINUTES = 120;

/** An episode left open this long is probably one someone forgot to close. */
const STALE_EPISODE_HOURS = 6;

interface SubscriptionRow {
  endpoint: string;
  subject_id: string;
  p256dh: string;
  auth: string;
}

interface SubjectRow {
  id: string;
  display_name: string;
  timezone: string;
  reminder_times: string[];
}

/** Minutes past local midnight, in the subject's own timezone. */
function localMinutesNow(timeZone: string, now: Date): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);

  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? "0");
  return (hour % 24) * 60 + minute;
}

/** "13:00:00" or "13:00" -> minutes past midnight. */
function parseTime(value: string): number | null {
  const match = /^(\d{1,2}):(\d{2})/.exec(value);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

export async function GET(request: Request) {
  // Vercel sends the secret as a bearer token. Without this the endpoint is a
  // public "send everyone a notification" button.
  let expected: string;
  try {
    expected = serverEnv.cronSecret();
  } catch (error) {
    console.error("[cron/reminders] not configured:", (error as Error).message);
    return NextResponse.json({ error: "Reminders are not configured." }, { status: 500 });
  }

  if (request.headers.get("authorization") !== `Bearer ${expected}`) {
    return NextResponse.json({ error: "Not authorised." }, { status: 401 });
  }

  try {
    webpush.setVapidDetails(
      serverEnv.vapidSubject(),
      serverEnv.vapidPublicKey(),
      serverEnv.vapidPrivateKey(),
    );
  } catch (error) {
    console.error("[cron/reminders] VAPID keys missing:", (error as Error).message);
    return NextResponse.json({ error: "Reminders are not configured." }, { status: 500 });
  }

  const admin = createServiceRoleClient();
  const now = new Date();

  const { data: subs } = await admin
    .from("push_subscriptions")
    .select("endpoint, subject_id, p256dh, auth")
    .is("failed_at", null);

  const subscriptions = (subs as SubscriptionRow[] | null) ?? [];
  if (subscriptions.length === 0) return NextResponse.json({ sent: 0, considered: 0 });

  const subjectIds = [...new Set(subscriptions.map((s) => s.subject_id))];
  const { data: subjectRows } = await admin
    .from("subjects")
    .select("id, display_name, timezone, reminder_times")
    .in("id", subjectIds);

  const subjects = new Map(
    ((subjectRows as SubjectRow[] | null) ?? []).map((s) => [s.id, s]),
  );

  // Worked out once per subject rather than once per subscription: a household
  // with three devices should get one decision and three deliveries, not three
  // independent decisions that could disagree.
  const messages = new Map<string, { title: string; body: string; tag: string; url: string }>();

  for (const subjectId of subjectIds) {
    const subject = subjects.get(subjectId);
    if (!subject) continue;

    const openCutoff = new Date(now.getTime() - STALE_EPISODE_HOURS * 3600_000).toISOString();
    const { data: openEpisodes } = await admin
      .from("episodes")
      .select("id, started_at, symptoms")
      .eq("subject_id", subjectId)
      .is("ended_at", null)
      .lt("started_at", openCutoff)
      .limit(1);

    // An episode left open for hours is the most valuable thing to ask about:
    // it is corrupting the duration of a real event that already happened, and
    // unlike a missed meal it can still be corrected accurately.
    if (openEpisodes && openEpisodes.length > 0) {
      const episode = openEpisodes[0] as { symptoms: string[] };
      messages.set(subjectId, {
        title: "Is that episode over?",
        body:
          episode.symptoms.length > 0
            ? `Still logging "${episode.symptoms.join(", ")}" as ongoing.`
            : "An episode is still open with no details added.",
        tag: "open-episode",
        url: "/episode",
      });
      continue;
    }

    const nowMinutes = localMinutesNow(subject.timezone, now);
    const due = (subject.reminder_times ?? []).some((raw) => {
      const at = parseTime(raw);
      if (at === null) return false;
      const delta = nowMinutes - at;
      return delta >= 0 && delta < WINDOW_MINUTES;
    });

    if (!due) continue;

    const since = new Date(now.getTime() - RECENT_MEAL_MINUTES * 60_000).toISOString();
    const { count } = await admin
      .from("meals")
      .select("*", { count: "exact", head: true })
      .eq("subject_id", subjectId)
      .gte("eaten_at", since);

    // Already logged something recently -- prompting anyway is how an app
    // teaches people to ignore it.
    if ((count ?? 0) > 0) continue;

    messages.set(subjectId, {
      title: "Anything to log?",
      body: `Nothing recorded for ${subject.display_name} in the last couple of hours.`,
      tag: "meal-prompt",
      url: "/log",
    });
  }

  let sent = 0;
  const dead: string[] = [];

  await Promise.all(
    subscriptions.map(async (sub) => {
      const message = messages.get(sub.subject_id);
      if (!message) return;

      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          },
          JSON.stringify(message),
        );
        sent += 1;
      } catch (error) {
        const status = (error as { statusCode?: number }).statusCode;
        // 404/410 mean the browser threw the subscription away -- the user
        // cleared site data or uninstalled the PWA. Marking it stops us
        // retrying it every fifteen minutes forever.
        if (status === 404 || status === 410) {
          dead.push(sub.endpoint);
        } else {
          console.error(`[cron/reminders] send failed (${status}):`, (error as Error).message);
        }
      }
    }),
  );

  if (dead.length > 0) {
    await admin
      .from("push_subscriptions")
      .update({ failed_at: new Date().toISOString() })
      .in("endpoint", dead);
  }

  return NextResponse.json({ sent, considered: subscriptions.length, retired: dead.length });
}
