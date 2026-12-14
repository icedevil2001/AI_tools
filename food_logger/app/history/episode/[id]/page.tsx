import Link from "next/link";
import { notFound } from "next/navigation";
import { EpisodeEditForm } from "@/components/EpisodeEditForm";
import { createClient } from "@/lib/supabase/server";
import { getActiveSubject } from "@/lib/subjects/active";
import { getGlucoseUnit } from "@/lib/profile";

export const dynamic = "force-dynamic";

export default async function EditEpisodePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createClient();

  // The subject filter is needed even though RLS is in force -- see the note in
  // the meal edit page.
  const subject = await getActiveSubject(supabase);
  if (!subject) notFound();

  const { data: episode } = await supabase
    .from("episodes")
    .select("*")
    .eq("id", id)
    .eq("subject_id", subject.id)
    .single();
  if (!episode) notFound();

  const glucoseUnit = await getGlucoseUnit(supabase);

  return (
    <main className="mx-auto w-full max-w-md px-5 pb-16 pt-8">
      <Link href="/history" className="text-sm text-ink/60 underline">
        ← Back to history
      </Link>
      <h1 className="mt-3 text-xl font-semibold text-ink">Edit episode</h1>

      <div className="mt-6">
        <EpisodeEditForm
          episodeId={episode.id}
          glucoseUnit={glucoseUnit}
          initial={{
            startedAt: episode.started_at,
            endedAt: episode.ended_at,
            symptoms: episode.symptoms ?? [],
            severity: episode.severity,
            vitals: {
              glucoseMmolL: episode.glucose_mmol_l ?? null,
              pulseBpm: episode.pulse_bpm ?? null,
              bpSystolic: episode.bp_systolic ?? null,
              bpDiastolic: episode.bp_diastolic ?? null,
            },
            notes: episode.notes ?? "",
          }}
        />
      </div>
    </main>
  );
}
