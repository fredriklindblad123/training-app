import type { createClient } from "@/lib/supabase/server";
import { calibrationProblem, type Calibration } from "@/lib/treadmill";

/* Mätta band att välja för ett pass (2026-11-29). Bara band med en
 * kalibrering som klarar rimlighetskontrollen (calibrationProblem): ett
 * omätt band kan inte säga vad det ska ställas på, och en felmätning gav
 * "ställ in −1:−15/km". */

type Supabase = Awaited<ReturnType<typeof createClient>>;

export type BandOption = { id: string; name: string; calibration: Calibration; photoUrl: string | null };

/** Tillfälliga länkar till bandens bilder (privat bucket), path → url. */
export async function photoUrls(supabase: Supabase, paths: (string | null)[]): Promise<Map<string, string>> {
  const list = paths.filter((p): p is string => !!p);
  if (list.length === 0) return new Map();
  const { data } = await supabase.storage.from("treadmill-photos").createSignedUrls(list, 60 * 60);
  return new Map(
    (data ?? []).filter((d) => d.signedUrl && d.path).map((d) => [d.path as string, d.signedUrl as string]),
  );
}


export async function loadBandOptions(supabase: Supabase): Promise<BandOption[]> {
  const [{ data: bands }, { data: cals }] = await Promise.all([
    supabase.from("treadmills").select("id, name, photo_path").order("name"),
    supabase
      .from("treadmill_calibrations")
      .select("treadmill_id, slope, intercept, loaded_factor, created_at")
      .order("created_at", { ascending: false }),
  ]);
  const latest = new Map<string, Calibration>();
  for (const c of (cals ?? []) as {
    treadmill_id: string;
    slope: number | string;
    intercept: number | string;
    loaded_factor: number | string | null;
  }[]) {
    if (!latest.has(c.treadmill_id)) {
      latest.set(c.treadmill_id, {
        slope: Number(c.slope),
        intercept: Number(c.intercept),
        loadedFactor: c.loaded_factor != null ? Number(c.loaded_factor) : null,
      });
    }
  }
  const usable = ((bands ?? []) as { id: string; name: string; photo_path: string | null }[]).filter(
    (b) => latest.has(b.id) && calibrationProblem(latest.get(b.id)!) == null,
  );
  const urls = await photoUrls(supabase, usable.map((b) => b.photo_path));
  return usable.map((b) => ({
    id: b.id,
    name: b.name,
    calibration: latest.get(b.id)!,
    photoUrl: b.photo_path ? (urls.get(b.photo_path) ?? null) : null,
  }));
}

/** Valt band per planerat pass. En egen fråga, och tom vid fel: kolumnen
 * kom med migrationen 20261129140000, och utan den ska passen visas som
 * förut i stället för att frågan för hela dagen faller. */
export async function loadPlannedTreadmills(supabase: Supabase, plannedIds: string[]): Promise<Map<string, string>> {
  if (plannedIds.length === 0) return new Map();
  // Nyckeln finns för varje löpbandspass; värdet är bandet, eller "" när
  // passet går på band utan att ett mätt band valts (on_treadmill, 2026-11-30).
  const { data, error } = await supabase
    .from("planned_workouts")
    .select("id, treadmill_id, on_treadmill")
    .in("id", plannedIds);
  if (error) return new Map();
  return new Map(
    ((data ?? []) as { id: string; treadmill_id: string | null; on_treadmill: boolean | null }[])
      .filter((r) => r.treadmill_id || r.on_treadmill)
      .map((r) => [r.id, r.treadmill_id ?? ""]),
  );
}
