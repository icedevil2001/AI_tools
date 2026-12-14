"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { isValidTimeZone } from "@/lib/profile";
import { createClient } from "@/lib/supabase/server";
import { getActiveSubject } from "@/lib/subjects/active";

const SyncTimeZoneSchema = z.object({
  timeZone: z.string().min(1).max(64),
});

/**
 * Record the browser's IANA zone on the profile.
 *
 * `profiles.timezone` defaults to 'UTC' and nothing ever wrote to it, so every
 * server-rendered timestamp was formatted in UTC regardless of where the user
 * actually is. The browser is the only thing that knows the answer, so it
 * reports it once per session and the server-rendered pages read it back.
 */
export async function syncTimeZone(input: z.input<typeof SyncTimeZoneSchema>) {
  const parsed = SyncTimeZoneSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid request." };

  // Validated against the runtime's own zone database rather than a regex: a
  // bad value here would make every later format() call throw.
  if (!isValidTimeZone(parsed.data.timeZone)) {
    return { ok: false, error: "Unrecognised timezone." };
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Not signed in." };

  const { error } = await supabase
    .from("profiles")
    .update({ timezone: parsed.data.timeZone })
    .eq("id", user.id);

  if (error) return { ok: false, error: error.message };

  // Bootstrap the subject's zone from whoever set it up.
  //
  // The shared timeline is rendered in the SUBJECT's zone, not each viewer's,
  // so that two contributors in different places never disagree about which day
  // a late-evening meal happened on. But `foodlog.handle_new_user` creates
  // subjects server-side, where the browser's zone is unknowable, so it has to
  // default to 'UTC' -- and a diary silently rendered in UTC is wrong for
  // almost everyone.
  //
  // 'UTC' is therefore treated as "never set" and filled in once from the first
  // owner to open the app. Anyone genuinely in UTC loses nothing; owners can
  // set it explicitly from the subjects screen either way.
  const subject = await getActiveSubject(supabase);
  if (subject?.role === "owner" && subject.timezone === "UTC" && parsed.data.timeZone !== "UTC") {
    const { error: subjectError } = await supabase
      .from("subjects")
      .update({ timezone: parsed.data.timeZone })
      .eq("id", subject.id);
    if (subjectError) {
      console.error("[syncTimeZone] could not set the subject zone:", subjectError.message);
    }
  }

  revalidatePath("/history");
  return { ok: true };
}
