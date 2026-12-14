import Link from "next/link";
import { NavBar } from "@/components/NavBar";
import { CheckinForm } from "@/components/CheckinForm";
import { NoSubject } from "@/components/SubjectBanner";
import { createClient } from "@/lib/supabase/server";
import { getActiveSubject } from "@/lib/subjects/active";
import { dayKey } from "@/lib/time";
import type { DailyContext } from "@/lib/supabase/schema.types";

export const dynamic = "force-dynamic";

/** Yesterday's date in the same zone, for carrying medications forward. */
function previousDay(isoDate: string): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

export default async function CheckinPage() {
  const supabase = await createClient();
  const subject = await getActiveSubject(supabase);

  if (!subject) {
    return (
      <main className="mx-auto w-full max-w-md px-5 pb-28 pt-8">
        <h1 className="text-xl font-semibold text-ink">Daily check-in</h1>
        <NoSubject />
        <NavBar />
      </main>
    );
  }

  // The date is computed in the SUBJECT's zone, not the server's. A check-in
  // filled in at half past midnight belongs to the day that just ended for the
  // person it describes, and getting this wrong misfiles a whole day's context
  // against the wrong meals.
  const today = dayKey(new Date().toISOString(), subject.timezone);
  const yesterday = previousDay(today);

  const { data: rows } = await supabase
    .from("daily_context")
    .select("*")
    .eq("subject_id", subject.id)
    .in("on_date", [today, yesterday]);

  const contexts = (rows as DailyContext[] | null) ?? [];
  const existing = contexts.find((c) => c.on_date === today) ?? null;
  const previous = contexts.find((c) => c.on_date === yesterday) ?? null;

  const dateLabel = new Intl.DateTimeFormat("en-GB", {
    timeZone: subject.timezone,
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(new Date());

  return (
    <main className="mx-auto w-full max-w-md px-5 pb-28 pt-8">
      <Link href="/log" className="text-sm text-ink/60 underline">
        ← Back
      </Link>
      <h1 className="mt-3 text-xl font-semibold text-ink">Daily check-in</h1>
      <p className="mt-1 text-sm text-ink/60">
        Sleep, stress and the rest cause these symptoms too. Recording them is what lets a
        food pattern be told apart from a run of bad nights.
      </p>

      <div className="mt-6">
        <CheckinForm
          onDate={today}
          dateLabel={dateLabel}
          existing={existing}
          yesterdayMedications={previous?.medications ?? []}
        />
      </div>

      <NavBar />
    </main>
  );
}
