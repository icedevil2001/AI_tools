"use server";

import { revalidatePath } from "next/cache";
import { createClient, createServiceRoleClient } from "@/lib/supabase/server";
import { getActiveSubject } from "@/lib/subjects/active";
import { runAnalysisForSubject } from "@/lib/analysis/run";

/**
 * Run the analysis now, rather than waiting for the fortnightly job.
 *
 * Skips the schedule but not the minimum-data gate: somebody pressing the
 * button has a reason, but four meals is still not enough to say anything
 * truthful about.
 */
export async function runAnalysisNow() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Not signed in." };

  const subject = await getActiveSubject(supabase);
  if (!subject) return { ok: false, error: "No log to analyse yet." };
  if (!subject.canEdit) {
    return { ok: false, error: "You have view-only access to this log." };
  }

  try {
    // Service role because analysis_runs deliberately has no client insert
    // policy -- a forgeable analysis row could put words into a report a
    // clinician reads.
    const admin = createServiceRoleClient();
    const outcome = await runAnalysisForSubject(
      admin,
      { id: subject.id, display_name: subject.displayName, timezone: subject.timezone },
      { ignoreSchedule: true, requestedBy: user.id },
    );

    revalidatePath("/insights");

    if (!outcome.ran) return { ok: false, error: outcome.reason ?? "Nothing to analyse." };
    return { ok: true };
  } catch (error) {
    console.error("[runAnalysisNow]", (error as Error).message);
    return { ok: false, error: "The analysis didn't complete. Try again shortly." };
  }
}
