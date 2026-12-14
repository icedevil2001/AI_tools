import { NextResponse } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { serverEnv } from "@/lib/supabase/env";
import { runAnalysisForSubject } from "@/lib/analysis/run";

export const runtime = "nodejs";
// A reasoning model over a whole diary, plus web searches. Slow by design.
export const maxDuration = 300;

/**
 * Fortnightly pattern analysis.
 *
 * Invoked daily by the Vercel cron, but the fortnightly interval and the
 * "only if something changed" rule are enforced in code rather than by the
 * schedule. That is not a workaround for the Hobby plan's daily-only cron, it
 * is the better design either way: the question is "is there new evidence", and
 * a calendar cannot answer it. A fortnight of silence produces no run and costs
 * nothing.
 */
export async function GET(request: Request) {
  let expected: string;
  try {
    expected = serverEnv.cronSecret();
  } catch (error) {
    console.error("[cron/analysis] not configured:", (error as Error).message);
    return NextResponse.json({ error: "Analysis is not configured." }, { status: 500 });
  }

  if (request.headers.get("authorization") !== `Bearer ${expected}`) {
    return NextResponse.json({ error: "Not authorised." }, { status: 401 });
  }

  const admin = createServiceRoleClient();

  const { data: subjects } = await admin
    .from("subjects")
    .select("id, display_name, timezone");

  const rows =
    (subjects as Array<{ id: string; display_name: string; timezone: string }> | null) ?? [];

  const outcomes = [];
  for (const subject of rows) {
    try {
      // Sequential rather than parallel: each call is a long reasoning request,
      // and running every household's at once would risk the function timeout
      // taking down analyses that would otherwise have finished.
      outcomes.push(await runAnalysisForSubject(admin, subject));
    } catch (error) {
      console.error(`[cron/analysis] ${subject.id} failed:`, (error as Error).message);
      outcomes.push({ subjectId: subject.id, ran: false, reason: (error as Error).message });
    }
  }

  return NextResponse.json({
    considered: rows.length,
    ran: outcomes.filter((o) => o.ran).length,
    outcomes,
  });
}
