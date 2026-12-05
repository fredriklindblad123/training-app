import type { createClient } from "@/lib/supabase/server";
import { groupActivitiesIntoSessions, type SessionActivity } from "@/lib/sessions";
import { median, percentile } from "@/lib/stats-utils";

/* Återhämtning och puls vid distansfart (2026-12-05) — separata linjer,
 * ALDRIG ett sammanvägt formindex.
 *
 * Fredrik bad om ett veckovis formindex "sammanvägt med pass, farter, puls,
 * känsla". Dataverifieringen 2026-12-05 underkände det mot Alices data:
 *   - Facit räcker inte: 9 lopp på 1500 m med underlag före, och loppen
 *     varierar lika mycket inom två veckor (4:48 → 4:56 på sex dagar) som
 *     över säsongen.
 *   - Sammanvägningen (z-poäng av puls vid fart, vilopuls, HRV) följde inte
 *     loppen: r = 0,35 / 0,07 / −0,03 en, två och tre veckor före (n = 9),
 *     och den följde förra veckans km (r = 0,30).
 *   - Repfart styrs av ordinationen, sömn är brus, Garmins känsla och RPE är
 *     för glesa och följer passtypen.
 * Det som bär, var för sig och bara för det de mäter:
 *   1. Vilopuls (och HRV, samma signal, r = 0,82 — därför aldrig ihopvägda):
 *      signalen är 2,4 gånger bruset per vecka. Följer belastning och årstid,
 *      inte form. Reagerade inte ens på förkylningen aug–sep 2026.
 *   2. Puls vid distansfart: brus ungefär lika stort som signalen per vecka,
 *      så bara som fyra veckors rullande värde. Syns tydligt efter uppehåll
 *      och sjukdom (+9 till +10 slag sep 2025 och sep 2026), annars brus.
 * Ingen linje får kallas form eller ge en prognos för lopp.
 *
 * FALLGROP: lutningen i puls mot fart (12,7 slag per m/s för Alice) är
 * hennes egen och dämpad av brus. Den räknas därför på löparens egna pass de
 * föregående 26 veckorna, aldrig som en konstant. */

type Supabase = Awaited<ReturnType<typeof createClient>>;

export type DailyPoint = {
  /** Veckans måndag. */
  week: string;
  /** Veckans median, null när färre än 5 av 7 dygn har värde. */
  value: number | null;
  /** Föregående 56 dygns median och kvartiler, null med under 28 dygn. */
  base: { median: number; q1: number; q3: number } | null;
};

export type EasyHrPoint = {
  week: string;
  /** Snitt av puls minus väntad puls vid farten, de 28 dygnen t.o.m.
   * veckans söndag. null med färre än 4 distanspass i fönstret. */
  value: number | null;
  /** Halva 95 %-intervallet (1,96 · sd / √n), slag. */
  margin: number | null;
  n: number;
};

export type RaceMark = { date: string; label: string };

export type RecoverySignals = {
  restingHr: DailyPoint[];
  hrv: DailyPoint[];
  easyHr: EasyHrPoint[];
  races: RaceMark[];
};

const MIN_DAYS_PER_WEEK = 5;
const BASE_DAYS = 56;
const MIN_BASE_DAYS = 28;
const EASY_WINDOW_DAYS = 28;
const MIN_EASY_SESSIONS = 4;
const FIT_DAYS = 182;
const MIN_FIT_SESSIONS = 12;
const MIN_EASY_SECONDS = 1200;

function shift(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function dailySeries(byDate: Map<string, number>, weeks: string[]): DailyPoint[] {
  return weeks.map((week) => {
    const days = Array.from({ length: 7 }, (_, i) => byDate.get(shift(week, i))).filter((v): v is number => v != null);
    const before = Array.from({ length: BASE_DAYS }, (_, i) => byDate.get(shift(week, -1 - i))).filter(
      (v): v is number => v != null,
    );
    return {
      week,
      value: days.length >= MIN_DAYS_PER_WEEK ? median(days) : null,
      base:
        before.length >= MIN_BASE_DAYS
          ? { median: median(before) as number, q1: percentile(before, 0.25) as number, q3: percentile(before, 0.75) as number }
          : null,
    };
  });
}

type EasySession = { date: string; hr: number; speed: number };

/** Distanspass ute på minst 20 min där alla fragment har puls och GAP. */
function easySessions(activities: (SessionActivity & { avg_gap_seconds_per_km: number | null })[]): EasySession[] {
  const out: EasySession[] = [];
  for (const s of groupActivitiesIntoSessions(activities)) {
    const acts = s.activities as (SessionActivity & { avg_gap_seconds_per_km: number | null })[];
    if (!acts.every((a) => a.category === "easy" && a.activity_type === "running")) continue;
    if (!acts.every((a) => a.avg_hr != null && a.avg_gap_seconds_per_km != null && (a.duration_seconds ?? 0) > 0)) continue;
    const dur = acts.reduce((t, a) => t + Number(a.duration_seconds), 0);
    if (dur < MIN_EASY_SECONDS) continue;
    const dist = acts.reduce((t, a) => t + Number(a.distance_meters ?? 0), 0);
    const gapTime = acts.reduce((t, a) => t + (Number(a.distance_meters ?? 0) / 1000) * Number(a.avg_gap_seconds_per_km), 0);
    if (!(dist > 0 && gapTime > 0)) continue;
    out.push({
      date: s.date,
      hr: acts.reduce((t, a) => t + Number(a.avg_hr) * Number(a.duration_seconds), 0) / dur,
      speed: dist / gapTime,
    });
  }
  return out;
}

function fit(points: EasySession[]): { slope: number; intercept: number } | null {
  if (points.length < MIN_FIT_SESSIONS) return null;
  const mx = points.reduce((t, p) => t + p.speed, 0) / points.length;
  const my = points.reduce((t, p) => t + p.hr, 0) / points.length;
  let sxx = 0;
  let sxy = 0;
  for (const p of points) {
    sxx += (p.speed - mx) ** 2;
    sxy += (p.speed - mx) * (p.hr - my);
  }
  if (sxx <= 0) return null;
  const slope = sxy / sxx;
  return { slope, intercept: my - slope * mx };
}

export async function fetchRecoverySignals(
  supabase: Supabase,
  userId: string,
  weeks: string[],
): Promise<RecoverySignals> {
  const first = weeks[0];
  const last = shift(weeks[weeks.length - 1], 6);
  const actFrom = shift(first, -(FIT_DAYS + EASY_WINDOW_DAYS));
  const [{ data: metrics }, { data: acts }, { data: comps }] = await Promise.all([
    supabase
      .from("daily_metrics")
      .select("metric_date, resting_hr, hrv_overnight_avg")
      .eq("user_id", userId)
      .gte("metric_date", shift(first, -BASE_DAYS))
      .lte("metric_date", last),
    supabase
      .from("activities")
      .select(
        "id, user_id, name, activity_type, start_time, duration_seconds, distance_meters, avg_hr, max_hr, training_load, category, category_source, avg_gap_seconds_per_km",
      )
      .eq("user_id", userId)
      .gte("start_time", actFrom)
      .lte("start_time", `${last}T23:59:59Z`),
    supabase
      .from("competition_events")
      .select("event, actual_result, competitions!inner(competition_date, user_id)")
      .eq("competitions.user_id", userId)
      .gte("competitions.competition_date", first)
      .lte("competitions.competition_date", last),
  ]);

  const rest = new Map<string, number>();
  const hrv = new Map<string, number>();
  for (const m of (metrics ?? []) as { metric_date: string; resting_hr: number | null; hrv_overnight_avg: number | null }[]) {
    if (m.resting_hr != null) rest.set(m.metric_date, Number(m.resting_hr));
    if (m.hrv_overnight_avg != null) hrv.set(m.metric_date, Number(m.hrv_overnight_avg));
  }

  const easy = easySessions((acts ?? []) as unknown as (SessionActivity & { avg_gap_seconds_per_km: number | null })[]);
  const easyHr: EasyHrPoint[] = weeks.map((week) => {
    const end = shift(week, 6);
    const winStart = shift(end, -(EASY_WINDOW_DAYS - 1));
    const line = fit(easy.filter((s) => s.date < winStart && s.date >= shift(winStart, -FIT_DAYS)));
    const inWin = easy.filter((s) => s.date >= winStart && s.date <= end);
    if (!line || inWin.length < MIN_EASY_SESSIONS) return { week, value: null, margin: null, n: inWin.length };
    const res = inWin.map((s) => s.hr - (line.intercept + line.slope * s.speed));
    const mean = res.reduce((t, r) => t + r, 0) / res.length;
    const sd = Math.sqrt(res.reduce((t, r) => t + (r - mean) ** 2, 0) / (res.length - 1));
    return { week, value: mean, margin: (1.96 * sd) / Math.sqrt(res.length), n: res.length };
  });

  const races = ((comps ?? []) as unknown as { event: string; actual_result: string | null; competitions: { competition_date: string } }[])
    .map((c) => ({ date: c.competitions.competition_date, label: `${c.event}${c.actual_result ? ` ${c.actual_result}` : ""}` }))
    .sort((a, b) => a.date.localeCompare(b.date));

  return { restingHr: dailySeries(rest, weeks), hrv: dailySeries(hrv, weeks), easyHr, races };
}
