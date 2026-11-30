/* Planens kvalitetspass delade som utfallet (2026-11-30, begärt).
 *
 * I utfallet räknas uppvärmning och nerjogg i ett tröskel- eller
 * intervallpass som distans (lib/quality-split.ts). Planen hade bara hela
 * passets distans och tid, så planens Distans blev för liten (cirka 18 km i
 * veckan) och Tröskel och Intervaller för stora, trots rätt total.
 *
 * Uppvärmningen läses ur passets beskrivning, där tränaren skriver den:
 *   "Planerad tid ca 55 min: 3 km upp- och nervärmning i 5:10/km (16 min), …"
 *   "… 4,9 km upp- och nerjogg i 5:10/km …"
 * Resten av passet — repen och vilorna mellan dem — är kvalitetsdelen,
 * samma gräns som i utfallet.
 *
 * Pass utan uppgift i beskrivningen får medianen för planens pass av samma
 * typ i samma urval (tröskel för sig, intervaller för sig). Finns ingen
 * alls delas passet inte. Inga lånade konstanter. */

export type EasyShare = { km: number; minutes: number | null };

const SPLIT_TYPES = new Set(["threshold", "interval"]);
const WARMUP = /(\d+(?:[.,]\d+)?)\s*km\s+upp-\s*och\s+ner(?:värmning|jogg)([^\n]*)/i;

/** Uppvärmning och nerjogg ur beskrivningen, eller null. */
export function easyFromDescription(description: string | null | undefined): EasyShare | null {
  const m = description?.match(WARMUP);
  if (!m) return null;
  const km = Number(m[1].replace(",", "."));
  if (!(km > 0)) return null;
  const rest = m[2] ?? "";
  const minMatch = rest.match(/^[^()]*\((\d+)\s*min\)/);
  const paceMatch = rest.match(/^\s*i\s+(\d{1,2})[:.](\d{2})\s*\/\s*km/);
  const minutes = minMatch
    ? Number(minMatch[1])
    : paceMatch
      ? (km * (Number(paceMatch[1]) * 60 + Number(paceMatch[2]))) / 60
      : null;
  return { km, minutes };
}

type PlanLike = {
  id: string;
  workout_type: string;
  description?: string | null;
  target_distance_meters: number | null;
  target_duration_seconds: number | null;
};

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length === 0 ? null : s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/** Distansdelen per planerat kvalitetspass, id → km och minuter. Andra
 * pass finns inte i kartan. Aldrig mer än passets egen distans eller tid. */
export function planEasyShares(planned: PlanLike[]): Map<string, EasyShare> {
  const parsed = new Map<string, EasyShare>();
  const byType = new Map<string, { km: number[]; minutes: number[] }>();
  for (const p of planned) {
    if (!SPLIT_TYPES.has(p.workout_type)) continue;
    const e = easyFromDescription(p.description);
    if (!e) continue;
    parsed.set(p.id, e);
    const t = byType.get(p.workout_type) ?? { km: [], minutes: [] };
    t.km.push(e.km);
    if (e.minutes != null) t.minutes.push(e.minutes);
    byType.set(p.workout_type, t);
  }
  const out = new Map<string, EasyShare>();
  for (const p of planned) {
    if (!SPLIT_TYPES.has(p.workout_type)) continue;
    const t = byType.get(p.workout_type);
    const e = parsed.get(p.id) ?? (t ? { km: median(t.km) ?? 0, minutes: median(t.minutes) } : null);
    if (!e) continue;
    const totalKm = (p.target_distance_meters ?? 0) / 1000;
    const totalMin = (p.target_duration_seconds ?? 0) / 60;
    out.set(p.id, {
      km: Math.min(e.km, totalKm),
      minutes: e.minutes == null ? null : Math.min(e.minutes, totalMin),
    });
  }
  return out;
}
