import type { createClient } from "@/lib/supabase/server";

/* Vilka trösklar som gällde vilken dag (2026-12-15, begärt: "ett nytt test
 * som är aktivt ska bara vara aktivt från det datum det gjordes, inte gälla
 * bakåt").
 *
 * Historiken är löparens aktiva stegtest (lactate_tests.active), äldst
 * först. Ett test gäller från sitt datum tills nästa aktiva test.
 *
 *   före första testet   det första testet. Det finns inget före det, och
 *                        att släppa trösklarna helt hade tömt alla vyer
 *                        bakåt. Samma val som zonerna (zone-sources.ts).
 *   från senaste testet  profilens värden (profiles.lt1_hr/lt2_hr), som är
 *                        "trösklarna nu". De hålls i takt med det senaste
 *                        aktiva testet, men kan ha justerats för hand under
 *                        Inställningar — och då är det de som gäller.
 *   utan aktiva test     profilens värden, som förut.
 *
 * Fallgropar
 * - Kolumnen active kom 2026-12-15 (migrationen 20261215120000). Före den
 *   ger frågan fel, och historiken blir tom: allt faller tillbaka på
 *   profilen, som innan.
 * - Jämför datum som YYYY-MM-DD-strängar, aldrig som Date: passets datum
 *   är svensk tid. */

export type ThresholdPeriod = {
  testId: string;
  /** YYYY-MM-DD, testdatumet. */
  from: string;
  lt1Hr: number | null;
  lt2Hr: number | null;
  lt1SpeedKmh: number | null;
  lt2SpeedKmh: number | null;
  analyzer: string;
};

export type ProfileThresholds = { lt1Hr: number | null; lt2Hr: number | null };

export type ThresholdsOn = ProfileThresholds & {
  /** Dagen trösklarna började gälla, eller null om de gäller hela vägen
   * bakåt (första testet, eller bara profilen). */
  from: string | null;
};

export async function loadThresholdHistory(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
): Promise<ThresholdPeriod[]> {
  const { data, error } = await supabase
    .from("lactate_tests")
    .select("id, tested_on, lt1_hr, lt2_hr, lt1_speed_kmh, lt2_speed_kmh, analyzer")
    .eq("user_id", userId)
    .eq("kind", "steg")
    .eq("active", true)
    .order("tested_on")
    .order("created_at");
  if (error || !data) return [];
  return (
    data as {
      id: string;
      tested_on: string;
      lt1_hr: number | null;
      lt2_hr: number | null;
      lt1_speed_kmh: number | string | null;
      lt2_speed_kmh: number | string | null;
      analyzer: string;
    }[]
  ).map((r) => ({
    testId: r.id,
    from: r.tested_on,
    lt1Hr: r.lt1_hr,
    lt2Hr: r.lt2_hr,
    lt1SpeedKmh: r.lt1_speed_kmh == null ? null : Number(r.lt1_speed_kmh),
    lt2SpeedKmh: r.lt2_speed_kmh == null ? null : Number(r.lt2_speed_kmh),
    analyzer: r.analyzer,
  }));
}

/** Index i historiken för perioden som gällde `date`. */
function periodIndex(history: ThresholdPeriod[], date: string): number {
  let k = 0;
  for (let i = 0; i < history.length; i++) if (history[i].from <= date) k = i;
  return k;
}

export function thresholdsOn(history: ThresholdPeriod[], profile: ProfileThresholds, date: string): ThresholdsOn {
  if (history.length === 0) return { ...profile, from: null };
  const k = periodIndex(history, date);
  const from = k === 0 ? null : history[k].from;
  if (k === history.length - 1) return { ...profile, from };
  return { lt1Hr: history[k].lt1Hr, lt2Hr: history[k].lt2Hr, from };
}

/** Trösklarnas perioder inom [fromDate, toDate], för referenslinjer i en
 * graf över tid: en linje per period, så att ett nytt test inte ritas
 * bakåt över pass som gjordes före det. */
export function thresholdSegments(
  history: ThresholdPeriod[],
  profile: ProfileThresholds,
  fromDate: string,
  toDate: string,
): { from: string; to: string; lt1Hr: number | null; lt2Hr: number | null }[] {
  if (history.length <= 1) {
    const t = thresholdsOn(history, profile, toDate);
    return [{ from: fromDate, to: toDate, lt1Hr: t.lt1Hr, lt2Hr: t.lt2Hr }];
  }
  const starts = [fromDate, ...history.map((h) => h.from).filter((d) => d > fromDate && d <= toDate)];
  return starts.map((s, i) => {
    const t = thresholdsOn(history, profile, s);
    return { from: s, to: starts[i + 1] ?? toDate, lt1Hr: t.lt1Hr, lt2Hr: t.lt2Hr };
  });
}
