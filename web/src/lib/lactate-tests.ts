import type { createClient } from "@/lib/supabase/server";
import type { LabZoneSet, LactateTestStep } from "@/lib/zone-sources";

/* Laktattester (2026-11-29): stegtest och laktat under pass, i
 * lactate_tests + lactate_samples. Se migrationen 20261129120000.
 *
 * FALLGROPAR
 * - Trösklarna räknas inte fram här. De sätts av den som tolkat testet.
 *   Att hitta LT1/LT2 ur en kurva är en metodfråga (fast 2/4 mmol, Dmax,
 *   baslinje + 1 ...) och ger olika svar på samma test; ett eget sätt
 *   skulle vara ett nytt mått som först måste prövas mot data.
 * - Mätare skiljer sig. Ett laboratorievärde och ett TaiDoc-värde är inte
 *   samma skala, så mätaren visas alltid bredvid testet.
 * - Farten är verklig fart. På ett mätt löpband är den omräknad med
 *   bandets kalibrering (belt_speed_kmh är vad bandet visade). */

export const SURFACE_LABELS: Record<string, string> = {
  lopband: "Löpband",
  bana_ute: "Bana ute",
  bana_inne: "Bana inne",
  vag: "Väg eller terräng",
};

export const KIND_LABELS: Record<string, string> = {
  steg: "Stegtest",
  pass: "Under pass",
};

/** Mätarna att välja bland. Gruppens egen först. */
export const ANALYZERS = ["TaiDoc (gruppens)", "Aktivitus (laboratorium)", "Annan"];

export type LactateSample = {
  seq: number;
  label: string | null;
  offsetSeconds: number | null;
  speedKmh: number | null;
  beltSpeedKmh: number | null;
  heartRate: number | null;
  lactateMmol: number;
  rpe: number | null;
};

export type LactateTest = {
  id: string;
  testedOn: string;
  kind: "steg" | "pass";
  surface: string;
  inclinePct: number | null;
  analyzer: string;
  treadmillName: string | null;
  activity: { id: string; name: string | null } | null;
  lt1Hr: number | null;
  lt1SpeedKmh: number | null;
  lt2Hr: number | null;
  lt2SpeedKmh: number | null;
  note: string | null;
  zoneSetId: string | null;
  samples: LactateSample[];
};

const n = (v: number | string | null | undefined) => (v == null ? null : Number(v));

type TestRow = {
  id: string;
  tested_on: string;
  kind: "steg" | "pass";
  surface: string;
  incline_pct: number | string | null;
  analyzer: string;
  zone_set_id: string | null;
  lt1_hr: number | null;
  lt1_speed_kmh: number | string | null;
  lt2_hr: number | null;
  lt2_speed_kmh: number | string | null;
  note: string | null;
  treadmills: { name: string } | null;
  activities: { id: string; name: string | null } | null;
  lactate_samples: {
    seq: number;
    label: string | null;
    offset_seconds: number | null;
    speed_kmh: number | string | null;
    belt_speed_kmh: number | string | null;
    heart_rate: number | null;
    lactate_mmol: number | string;
    rpe: number | null;
  }[];
};

/** Alla löparens tester, nyast först. null om tabellen saknas (före
 * migrationen) — sidan visar då ett tomt läge i stället för att krascha. */
export async function loadLactateTests(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
): Promise<LactateTest[] | null> {
  const { data, error } = await supabase
    .from("lactate_tests")
    .select(
      "id, tested_on, kind, surface, incline_pct, analyzer, zone_set_id, lt1_hr, lt1_speed_kmh, lt2_hr, lt2_speed_kmh, note, treadmills(name), activities(id, name), lactate_samples(seq, label, offset_seconds, speed_kmh, belt_speed_kmh, heart_rate, lactate_mmol, rpe)",
    )
    .eq("user_id", userId)
    .order("tested_on", { ascending: false })
    .order("created_at", { ascending: false });
  if (error) return null;
  return ((data ?? []) as unknown as TestRow[]).map((r) => ({
    id: r.id,
    testedOn: r.tested_on,
    kind: r.kind,
    surface: r.surface,
    inclinePct: n(r.incline_pct),
    analyzer: r.analyzer,
    treadmillName: r.treadmills?.name ?? null,
    activity: r.activities,
    lt1Hr: r.lt1_hr,
    lt1SpeedKmh: n(r.lt1_speed_kmh),
    lt2Hr: r.lt2_hr,
    lt2SpeedKmh: n(r.lt2_speed_kmh),
    note: r.note,
    zoneSetId: r.zone_set_id,
    samples: [...r.lactate_samples]
      .sort((a, b) => a.seq - b.seq)
      .map((s) => ({
        seq: s.seq,
        label: s.label,
        offsetSeconds: s.offset_seconds,
        speedKmh: n(s.speed_kmh),
        beltSpeedKmh: n(s.belt_speed_kmh),
        heartRate: s.heart_rate,
        lactateMmol: Number(s.lactate_mmol),
        rpe: s.rpe,
      })),
  }));
}

/** Ett stegtest i den form diagrammet (LactateTestChart) ritar. Zonerna
 * bakom pulskurvan kommer från testets egen zonuppsättning när den finns,
 * annars från de tolkade trösklarna; utan trösklar ritas inga zoner. */
export function chartInput(
  test: LactateTest,
  zoneSet: LabZoneSet | null,
): { set: LabZoneSet; steps: LactateTestStep[] } | null {
  const steps: LactateTestStep[] = test.samples
    .filter((s) => s.offsetSeconds != null)
    .map((s) => ({
      offsetSeconds: s.offsetSeconds!,
      speedKmh: s.speedKmh,
      heartRate: s.heartRate,
      lactateMmol: s.lactateMmol,
      rpe: s.rpe,
    }));
  if (steps.filter((s) => s.speedKmh != null).length < 2) return null;
  if (zoneSet && zoneSet.id === test.zoneSetId) return { set: zoneSet, steps };
  const hrs = steps.map((s) => s.heartRate).filter((h): h is number => h != null);
  const low = hrs.length ? Math.min(...hrs) - 5 : NaN;
  const lt1 = test.lt1Hr ?? NaN;
  const lt2 = test.lt2Hr ?? NaN;
  return {
    steps,
    set: {
      id: test.id,
      label: `${KIND_LABELS[test.kind]} ${test.testedOn}`,
      validFrom: test.testedOn,
      source: "test_lactate",
      z2Low: low,
      z3Low: lt1,
      z4Low: lt2,
      z5Low: lt2 + 5,
      maxHr: null,
      lt1Hr: test.lt1Hr,
      lt2Hr: test.lt2Hr,
      lt1SpeedKmh: test.lt1SpeedKmh,
      lt2SpeedKmh: test.lt2SpeedKmh,
    },
  };
}
