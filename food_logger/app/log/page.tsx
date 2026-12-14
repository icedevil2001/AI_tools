import Link from "next/link";
import { MealForm } from "@/components/MealForm";
import { QuickAdd } from "@/components/QuickAdd";
import { Disclaimer } from "@/components/Disclaimer";
import { getMealTemplates } from "@/lib/meals/templates";
import { getIngredientHistory } from "@/lib/ingredients/flags";
import { dayKey } from "@/lib/time";
import { NavBar } from "@/components/NavBar";
import { NoSubject, SubjectBanner } from "@/components/SubjectBanner";
import { createClient } from "@/lib/supabase/server";
import { getActiveSubject } from "@/lib/subjects/active";
import type { MealWithTiming } from "@/lib/supabase/schema.types";

export const dynamic = "force-dynamic";

export default async function LogPage() {
  const supabase = await createClient();
  const subject = await getActiveSubject(supabase);

  if (!subject) {
    return (
      <main className="mx-auto w-full max-w-md px-5 pb-28 pt-8">
        <h1 className="text-xl font-semibold text-ink">Log a meal</h1>
        <NoSubject />
        <NavBar />
      </main>
    );
  }

  // Read the gap from the view rather than computing it here, so the number
  // shown always matches what the rest of the app derives.
  //
  // The subject filter is not redundant with RLS: RLS returns every subject
  // this user can see, so without it someone caring for two people would get
  // the more recent of two unrelated timelines.
  const { data } = await supabase
    .from("v_meals")
    .select("eaten_at")
    .eq("subject_id", subject.id)
    .order("eaten_at", { ascending: false })
    .limit(1);

  // Prompted here rather than on its own tab: /log is the screen people open
  // daily, so it is the only place a daily habit can realistically be formed.
  const today = dayKey(new Date().toISOString(), subject.timezone);

  // Issued together, not one after another. These four are independent, and
  // awaiting them in sequence meant four round trips stacked end to end.
  const [templates, history, { count: checkinCount }] = await Promise.all([
    getMealTemplates(supabase, subject.id),
    getIngredientHistory(supabase, subject.id),
    supabase
      .from("daily_context")
      .select("*", { count: "exact", head: true })
      .eq("subject_id", subject.id)
      .eq("on_date", today),
  ]);
  const needsCheckin = (checkinCount ?? 0) === 0;

  const lastMeal = (data as Pick<MealWithTiming, "eaten_at">[] | null)?.[0] ?? null;
  const minutesSinceLastMeal = lastMeal
    ? Math.round((Date.now() - new Date(lastMeal.eaten_at).getTime()) / 60000)
    : null;

  return (
    <main className="mx-auto w-full max-w-md px-5 pb-28 pt-8">
      <h1 className="text-xl font-semibold text-ink">Log a meal</h1>
      <p className="mt-1 text-sm text-ink/60">
        Take a photo and check what the AI found, or type it in yourself.
      </p>

      <SubjectBanner subject={subject} />

      {needsCheckin && (
        <Link
          href="/checkin"
          className="mt-4 flex items-baseline justify-between gap-3 rounded-xl border border-ink/15 bg-white px-4 py-3"
        >
          <span className="text-sm text-ink/80">Today&apos;s check-in isn&apos;t done</span>
          <span className="shrink-0 text-xs font-medium underline">Takes 20 seconds</span>
        </Link>
      )}

      <div className="mt-6 space-y-8">
        <QuickAdd />
        <MealForm
          minutesSinceLastMeal={minutesSinceLastMeal}
          templates={templates}
          history={history}
        />
      </div>

      <Disclaimer />

      <NavBar />
    </main>
  );
}
