import Link from "next/link";
import { notFound } from "next/navigation";
import { MealEditForm } from "@/components/MealEditForm";
import { createClient } from "@/lib/supabase/server";
import { getActiveSubject } from "@/lib/subjects/active";
import { getIngredientHistory } from "@/lib/ingredients/flags";
import type { ChipIngredient } from "@/components/IngredientChips";

export const dynamic = "force-dynamic";

export default async function EditMealPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();

  // The subject filter is needed even though RLS is in force. RLS restricts
  // this to subjects the user belongs to, which for a carer looking after two
  // people is more than one -- so a deep link to the other subject's row would
  // otherwise open an edit form for a timeline they are not currently viewing.
  const subject = await getActiveSubject(supabase);
  if (!subject) notFound();

  const { data: meal } = await supabase
    .from("meals")
    .select("*, meal_ingredients(source, confidence, quantity_note, ingredients(name))")
    .eq("id", id)
    .eq("subject_id", subject.id)
    .single();

  if (!meal) notFound();

  const history = await getIngredientHistory(supabase, subject.id);

  const ingredients: ChipIngredient[] = (
    meal.meal_ingredients as Array<{
      source: "ai" | "manual";
      confidence: number | null;
      quantity_note: string | null;
      ingredients: { name: string } | null;
    }>
  )
    .filter((mi) => mi.ingredients)
    .map((mi) => ({
      name: mi.ingredients!.name,
      source: mi.source,
      confidence: mi.confidence,
      quantityNote: mi.quantity_note,
    }));

  return (
    <main className="mx-auto w-full max-w-md px-5 pb-16 pt-8">
      <Link href="/history" className="text-sm text-ink/60 underline">
        ← Back to history
      </Link>
      <h1 className="mt-3 text-xl font-semibold text-ink">Edit meal</h1>

      <div className="mt-6">
        <MealEditForm
          mealId={meal.id}
          history={history}
          initial={{
            eatenAt: meal.eaten_at,
            portionSize: meal.portion_size ?? "",
            notes: meal.notes ?? "",
            ingredients,
          }}
        />
      </div>
    </main>
  );
}
