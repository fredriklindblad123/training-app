import { createClient } from "@/lib/supabase/server";
import { getScopedProfile, resolveScopedUserId, viewableAthletes } from "@/lib/auth-scope";
import { getViewMode } from "@/lib/view-mode";
import { addDays, toDateKey } from "@/lib/planning";
import { PageHeader } from "@/components/ui/Page";
import { LactateTestForm } from "@/components/LactateTestForm";
import { loadBandOptions } from "@/lib/treadmill-options";

/* Nytt laktattest (2026-11-29): stegtest eller laktat från ett pass. Kan
 * öppnas från dagvyn med passet förvalt (?typ=pass&datum=…&aktivitet=…). */

export default async function NyttLaktattest({
  searchParams,
}: {
  searchParams: Promise<{ athlete?: string; typ?: string; datum?: string; aktivitet?: string }>;
}) {
  const sp = await searchParams;
  const supabase = await createClient();
  const scoped = await getScopedProfile(supabase);
  if (!scoped) return null;
  const runnerMode = (await getViewMode()) === "runner";
  const userId = resolveScopedUserId(scoped, sp.athlete, runnerMode);
  const name = viewableAthletes(scoped).find((a) => a.id === userId)?.fullName ?? null;
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Stockholm" });
  const since = toDateKey(addDays(new Date(`${today}T12:00:00`), -120));

  const [{ data: acts }, { data: bands }, { data: cals }] = await Promise.all([
    supabase
      .from("activities")
      .select("id, name, start_time")
      .eq("user_id", userId)
      .gte("start_time", since)
      .order("start_time", { ascending: false }),
    supabase.from("treadmills").select("id, name").order("name"),
    supabase.from("treadmill_calibrations").select("treadmill_id"),
  ]);
  const bandOptions = await loadBandOptions(supabase);
  const calibrated = new Set(((cals ?? []) as { treadmill_id: string }[]).map((c) => c.treadmill_id));

  return (
    <div className="flex flex-1 flex-col gap-6 px-4 py-6 sm:px-6 sm:py-8">
      <PageHeader
        title={sp.typ === "pass" ? "Laktat från ett pass" : "Nytt stegtest"}
        lead={scoped.role === "coach" && userId !== scoped.userId && name ? `För ${name}.` : "Fyll i det du mätt. Bara laktatet krävs."}
      />
      <LactateTestForm
        athlete={scoped.role === "coach" && !runnerMode ? userId : null}
        initialKind={sp.typ === "pass" ? "pass" : "steg"}
        initialDate={sp.datum && /^\d{4}-\d{2}-\d{2}$/.test(sp.datum) ? sp.datum : today}
        initialActivity={sp.aktivitet ?? null}
        activities={((acts ?? []) as { id: string; name: string | null; start_time: string }[]).map((a) => ({
          id: a.id,
          name: a.name,
          date: new Date(a.start_time).toLocaleDateString("sv-SE", { timeZone: "Europe/Stockholm" }),
        }))}
        treadmills={((bands ?? []) as { id: string; name: string }[]).map((b) => ({
          ...b,
          calibrated: calibrated.has(b.id),
          calibration: bandOptions.find((o) => o.id === b.id)?.calibration ?? null,
        }))}
        defaultTreadmill={null}
      />
    </div>
  );
}
