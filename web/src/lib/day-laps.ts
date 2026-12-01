import type { createClient } from "@/lib/supabase/server";
import { groupActivitiesIntoSessions, type SessionActivity, type TrainingSession } from "@/lib/sessions";
import { easyPartsFromLaps, THRESHOLD_FLOOR_PACE, type EasyPart, type SplitLap } from "@/lib/quality-split";
import { CATEGORY_LABELS, type ActivityCategory } from "@/lib/categories";
import { formatDuration, formatKm, formatPace } from "@/lib/format";
import type { LapActivity, MergedSplitRow } from "@/components/LapSections";
import { loadLactateTests, type LactateTest } from "@/lib/lactate-tests";

/* Varvtabellens data för en dag (2026-11-29). Delad mellan dagvyn och Idag,
 * så att de visar samma tabell (components/LapSections.tsx). */

type ActivityRow = {
  id: string;
  activity_type?: string | null;
  name: string | null;
  category: string | null;
  source: string | null;
  start_time: string;
  distance_meters: number | null;
  duration_seconds: number | null;
  avg_hr: number | null;
  activity_splits?: (SplitLap & { hr_end: number | null })[] | null;
};

/** Aktiviteterna i de pass som har varv: passets egna aktiviteter med
 * (uppvärmning och nerjogg utan varv tas med, i tidsordning). */
export function buildLapActivities(
  activities: ActivityRow[],
  mergedByActivity: Map<string, MergedSplitRow[]>,
  sessions: TrainingSession[],
  easyParts: Map<string, EasyPart>,
  floor: number | null,
  /** Dagens laktattester; ett passtest kopplat till aktiviteten fyller
   * laktatkolumnerna ("Rep n" → repnummer). */
  lactateTests: LactateTest[] = [],
): LapActivity[] {
  const garmin = activities.filter((a) => a.source !== "manual");
  const withLaps = new Set(garmin.filter((a) => (mergedByActivity.get(a.id) ?? []).length > 0).map((a) => a.id));
  const include = new Set<string>();
  for (const s of sessions) {
    if (s.activities.some((f) => withLaps.has(f.id))) for (const f of s.activities) include.add(f.id);
  }
  for (const id of withLaps) include.add(id);

  return garmin
    .filter((a) => include.has(a.id))
    .map((a) => {
      const sess = sessions.find((x) => x.dominantActivity.id === a.id);
      const e = sess ? easyParts.get(a.id) : undefined;
      const splitNote =
        sess && e && e.meters >= 100 && floor != null
          ? `${CATEGORY_LABELS[a.category as ActivityCategory] ?? "Kvalitet"} ${formatKm(Math.max(0, sess.distanceMeters - e.meters))} · distans (uppvärmning och nerjogg) ${formatKm(e.meters)}, ${formatDuration(e.seconds)}. Varv och egna aktiviteter långsammare än ${formatPace(floor)} räknas som distans.`
          : null;
      return {
        id: a.id,
        name: a.name,
        category: a.category,
        start_time: a.start_time,
        distance_meters: a.distance_meters,
        duration_seconds: a.duration_seconds,
        avg_hr: a.avg_hr,
        laps: (a.activity_splits ?? []).map((l) => ({ split_index: l.split_index, hr_end: l.hr_end ?? null })),
        merged: mergedByActivity.get(a.id) ?? [],
        splitNote,
        activity_type: a.activity_type ?? null,
        lactate: lactateFor(a.id, lactateTests),
      };
    });
}

function lactateFor(activityId: string, tests: LactateTest[]): LapActivity["lactate"] {
  // Inmatat i varvtabellen för aktiviteten, annars mot dagens planerade
  // pass (PlannedLactateEditor) — båda märkta "Rep n".
  const t =
    tests.find((x) => x.kind === "pass" && x.activity?.id === activityId) ??
    tests.find((x) => x.kind === "pass" && x.activity == null && x.plannedWorkoutId != null);
  if (!t) return null;
  const byRep: NonNullable<LapActivity["lactate"]>["byRep"] = {};
  const bySplit: NonNullable<LapActivity["lactate"]>["bySplit"] = {};
  for (const s of t.samples) {
    const v = { mmol: s.lactateMmol, rpe: s.rpe, speedKmh: s.speedKmh, heartRate: s.heartRate };
    if (s.splitIndex != null) {
      bySplit[s.splitIndex] = v;
      continue;
    }
    const m = s.label?.match(/^Rep (\d+)$/);
    if (m) byRep[Number(m[1])] = v;
  }
  return { surface: t.surface, analyzer: t.analyzer, bySplit, byRep };
}

/** Hämtar och bygger dagens varvtabell (för Idag). */
export async function loadDayLaps(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
  dateStr: string,
  nextDateStr: string,
): Promise<LapActivity[]> {
  const { data } = await supabase
    .from("activities")
    .select("*, activity_splits(*)")
    .eq("user_id", userId)
    .gte("start_time", dateStr)
    .lt("start_time", nextDateStr)
    .order("start_time");
  const acts = (data ?? []) as unknown as ActivityRow[];
  if (acts.length === 0) return [];
  const { data: merged } = await supabase.rpc("merged_splits", { activity_ids: acts.map((a) => a.id) });
  const mergedBy = new Map<string, MergedSplitRow[]>();
  for (const r of (merged ?? []) as MergedSplitRow[]) mergedBy.set(r.activity_id, [...(mergedBy.get(r.activity_id) ?? []), r]);
  const sessions = groupActivitiesIntoSessions(acts as unknown as SessionActivity[]);
  const laps = new Map<string, SplitLap[]>(acts.map((a) => [a.id, (a.activity_splits ?? []) as SplitLap[]]));
  const easy = easyPartsFromLaps(userId, sessions, laps);
  const tests = ((await loadLactateTests(supabase, userId)) ?? []).filter((t) => t.testedOn === dateStr);
  return buildLapActivities(acts, mergedBy, sessions, easy, THRESHOLD_FLOOR_PACE[userId] ?? null, tests);
}
