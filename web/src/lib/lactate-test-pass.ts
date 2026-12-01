import type { createClient } from "@/lib/supabase/server";
import { STEP_PROTOCOL } from "@/lib/lactate-tests";

/* Standardpasset "Laktattest – stegtest" (2026-12-01, begärt): samma
 * upplägg som Alices test hos Aktivitus 29/9 (STEP_PROTOCOL). Läggs in från
 * blocket (veckovyn) eller dagvyn som ett vanligt planerat pass av typen
 * test, med stegen som repgrupper — ett steg per grupp, 4 min i stegets
 * fart. Stegen justeras i passets vanliga redigerare: ta bort steg, ändra
 * fart eller tid.
 *
 * När passet körts är Garmin-passet det genomförda passet (volym, plan mot
 * utfall). Testets värden — fart, puls, laktat, Borg och trösklar — matas
 * in vid passet i dagvyn och sparas som ett laktattest kopplat till det
 * planerade passet (lactate_tests.planned_workout_id). */

export const LACTATE_TEST_TITLE = "Laktattest – stegtest";

/** Ett planerat laktattest känns igen på typen och titeln; ett fälttest på
 * 30 minuter (THRESHOLD_TEST_PROTOCOL) har samma typ men inte titeln. */
export function isLactateTestPass(p: { workout_type: string; title?: string | null }): boolean {
  return p.workout_type === "test" && /laktattest/i.test(p.title ?? "");
}

export function lactateTestPlan() {
  const P = STEP_PROTOCOL;
  const speeds = Array.from({ length: P.steps }, (_, i) => P.startKmh + i * P.incrementKmh);
  const description =
    `Stegtest som laboratoriets: löpband utan lutning, laktat i vila före start, sedan ${P.stepMinutes} min per steg ` +
    `från ${P.startKmh} km/h och ${P.incrementKmh} km/h mer per steg (${speeds.join(", ")} km/h). ` +
    `Laktat, puls och Borg i slutet av varje steg, tills ett steg inte går att fullfölja. ` +
    `Uppvärmning 10–15 min lugnt före vilovärdet. Ta bort steg eller ändra farterna under Ändra stegen.`;
  return {
    title: LACTATE_TEST_TITLE,
    description,
    durationSeconds: (15 + P.stepMinutes * P.steps) * 60,
    groups: speeds.map((kmh, i) => ({
      sort_order: i + 1,
      reps: 1,
      distance_meters: null,
      duration_seconds: P.stepMinutes * 60,
      target_pace_seconds_per_km: Math.round(3600 / kmh),
      recovery_seconds: null,
      recovery_kind: null,
      note: `Steg ${i + 1} · ${kmh} km/h`,
    })),
  };
}

/** Lägger in standardpasset för löparna på datumet, i första lediga pass
 * (förmiddag, eftermiddag, kväll), med stegen som repgrupper. */
export async function insertLactateTestPass(
  supabase: Awaited<ReturnType<typeof createClient>>,
  input: { userIds: string[]; date: string; blockId: string | null; status?: "planned" | "modified" },
): Promise<number> {
  const plan = lactateTestPlan();
  const { data: dayRows } = await supabase
    .from("planned_workouts")
    .select("user_id, slot")
    .eq("scheduled_date", input.date)
    .in("user_id", input.userIds);
  const used = new Set(((dayRows ?? []) as { slot: number | null }[]).map((r) => r.slot ?? 1));
  const slot = [1, 2, 3].find((s) => !used.has(s));
  if (slot == null) return 0;
  const { data: rows, error } = await supabase
    .from("planned_workouts")
    .insert(
      input.userIds.map((uid) => ({
        user_id: uid,
        scheduled_date: input.date,
        slot,
        workout_type: "test",
        title: plan.title,
        description: plan.description,
        target_duration_seconds: plan.durationSeconds,
        on_treadmill: true,
        block_id: input.blockId,
        status: input.status ?? "planned",
      })),
    )
    .select("id");
  if (error || !rows) return 0;
  await supabase
    .from("planned_rep_groups")
    .insert(rows.flatMap((r) => plan.groups.map((g) => ({ ...g, planned_workout_id: r.id as string }))));
  return rows.length;
}
