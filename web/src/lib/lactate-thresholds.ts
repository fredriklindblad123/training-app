/* Förslag på LT1 och LT2 ur ett stegtests laktatkurva (2026-12-15, begärt).
 *
 * Det är ett FÖRSLAG. Den som tolkar testet justerar det, och det som sparas
 * är det som tolkaren godkänt. Olika sätt att läsa en laktatkurva ger olika
 * trösklar för samma test, så metoden står alltid utskriven bredvid.
 *
 * Metoderna valdes mot det enda testet med en oberoende tolkning: Aktivitus
 * stegtest 29/9, där laboratoriet satte LT1 vid 13,0 km/h (puls 183) och
 * LT2 vid 15,0 km/h (puls 197). Se docs/laktattrosklar.md.
 *
 *   LT1  sista steget där laktatet ligger under lägsta värdet under
 *        arbete + 1,0 mmol/l. Stegvis, som laboratoriet läser den.
 *        29/9: 13,0 km/h, puls 183 — samma som laboratoriet.
 *   LT2  där kurvan passerar 4 mmol/l, linjärt mellan stegen.
 *        29/9: 14,5 km/h, puls 195 — laboratoriet satte 15,0 och 197.
 *        Alla prövade metoder hamnade under laboratoriet (13,7–14,6);
 *        4 mmol/l låg närmast och är den enda som inte flyttar sig om
 *        testet bryts ett steg tidigare. Dmax-familjen föll 0,7 km/h då.
 *
 * Pulsen hämtas från stegen med linjär interpolation. Vilovärdet före start
 * räknas inte: det är ofta högre än de första stegen (1,3 mot 0,9 på 29/9).
 *
 * Fallgropar
 * - Ett enda test med facit. Regeln är prövad, inte bevisad: den ska läsas
 *   som ett förslag, och skärmen säger det.
 * - Färre än fyra steg med fart och laktat ger inget förslag.
 * - Ett test som aldrig når 4 mmol/l ger ingen LT2. 4 mmol/l är en fast
 *   nivå; för en löpare som har sin tröskel långt från den blir förslaget
 *   fel, och det är därför det går att justera.
 * - Farten är verklig fart (lactate_samples.speed_kmh). */

export type ThresholdPoint = { speedKmh: number; heartRate: number | null; lactateMmol: number };

export type ThresholdSuggestion = {
  lt1: { speedKmh: number; heartRate: number | null } | null;
  lt2: { speedKmh: number; heartRate: number | null } | null;
  /** Varför ett förslag saknas, i klartext. null när båda finns. */
  missing: string | null;
};

export const LT1_RISE_MMOL = 1.0;
export const LT2_LEVEL_MMOL = 4.0;
export const MIN_STEPS = 4;

/** Metoderna i en mening, för skärmen. */
export const SUGGESTION_METHOD =
  "LT1 är sista steget under lägsta laktatet + 1,0 mmol/l, LT2 där kurvan passerar 4 mmol/l.";

function hrAt(points: ThresholdPoint[], speed: number): number | null {
  const pts = points.filter((p) => p.heartRate != null);
  if (pts.length === 0) return null;
  if (speed <= pts[0].speedKmh) return pts[0].heartRate;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    if (speed <= b.speedKmh) {
      const t = (speed - a.speedKmh) / (b.speedKmh - a.speedKmh || 1);
      return Math.round(a.heartRate! + t * (b.heartRate! - a.heartRate!));
    }
  }
  return pts[pts.length - 1].heartRate;
}

export function suggestThresholds(samples: ThresholdPoint[]): ThresholdSuggestion {
  // Ett stick per fart, i fartordning. Vilan (ingen fart) räknas inte.
  const points = samples
    .filter((s) => s.speedKmh > 0 && Number.isFinite(s.lactateMmol))
    .sort((a, b) => a.speedKmh - b.speedKmh);
  if (points.length < MIN_STEPS) {
    return { lt1: null, lt2: null, missing: `Förslaget kräver minst ${MIN_STEPS} steg med fart och laktat.` };
  }

  const base = Math.min(...points.map((p) => p.lactateMmol));
  const below = points.filter((p) => p.lactateMmol < base + LT1_RISE_MMOL);
  const lt1Point = below.length > 0 && below.length < points.length ? below[below.length - 1] : null;
  const lt1 = lt1Point ? { speedKmh: lt1Point.speedKmh, heartRate: lt1Point.heartRate } : null;

  let lt2: ThresholdSuggestion["lt2"] = null;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (a.lactateMmol < LT2_LEVEL_MMOL && b.lactateMmol >= LT2_LEVEL_MMOL) {
      const t = (LT2_LEVEL_MMOL - a.lactateMmol) / (b.lactateMmol - a.lactateMmol);
      const v = Math.round((a.speedKmh + t * (b.speedKmh - a.speedKmh)) * 10) / 10;
      if (!lt1 || v > lt1.speedKmh) lt2 = { speedKmh: v, heartRate: hrAt(points, v) };
      break;
    }
  }

  const missing =
    lt1 && lt2
      ? null
      : !lt2 && Math.max(...points.map((p) => p.lactateMmol)) < LT2_LEVEL_MMOL
        ? "Inget steg når 4 mmol/l, så det finns inget förslag på LT2."
        : !lt1
          ? "Kurvan stiger redan från första steget, så det finns inget förslag på LT1."
          : "Kurvan ger inget tydligt förslag på LT2.";
  return { lt1, lt2, missing };
}
