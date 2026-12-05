/* Löpbandets verkliga fart (2026-11-28).
 *
 * Ett löpband visar en fart som sällan stämmer: rullens diameter, slitet
 * band och en motor som tappar under belastning ger ofta några procent fel,
 * och vid tröskelfart är 3 % runt 7 s/km — lika mycket som skillnaden
 * mellan två tröskelpass. Appen mäter därför bandet: ett kritstreck på
 * bandet, bandets längd mätt med måttband, och tiden för ett antal varv vid
 * några inställda farter. Verklig fart = bandets längd / tid per varv.
 *
 * Det här är bara räkningen. Mätningen (kamera eller knackning) ger en lista
 * med tidpunkter då strecket passerade; resten sker här, så att samma regler
 * gäller oavsett hur tidpunkterna togs fram.
 *
 * FALLGROPAR
 * - Bandets längd avgör noggrannheten. 1 cm fel på 3 m är 0,33 %, cirka
 *   1 s/km vid 4:00. Knackningens ojämnhet jämnas ut av antalet varv.
 * - Ett missat varv eller en dubbelknack får inte ändra resultatet. Varje
 *   tidsavstånd avrundas därför till ett helt antal varv mot medianen, och
 *   varvtiden är lutningen i en regression av tid mot varvnummer.
 * - Bandet tappar fart under en löpare. En mätning på tomt band säger inget
 *   om det; kontrollmätningen med löpare ger en faktor som läggs på linjen.
 * - Linjen räknas i km/h, inte i min/km. Felet är en procent av farten
 *   (plus en liten förskjutning), och det är linjärt i fart, inte i tempo. */

export type Revolutions = {
  /** Antal hela varv mellan första och sista använda passagen. */
  revs: number;
  /** Tid från första till sista använda passagen, sekunder. */
  seconds: number;
  /** Tid per varv ur regressionen, sekunder. */
  period: number;
  /** Passager som räkningen bygger på. */
  used: number;
  /** Passager som sorterats bort: dubbletter, falska passager mitt emellan
   * varv, och varv som avvek från linjen. */
  rejected: number;
  /** De första passagerna, som alltid tas bort. */
  skipped: number;
  /** Tidsavstånd som tolkats som missade varv (två eller fler varv). */
  missed: number;
  /** Spridning kring linjen, i procent av varvtiden. */
  jitterPct: number;
  /** Tillräckligt underlag och liten spridning; annars bör farten mätas om. */
  reliable: boolean;
};

/* Robust varvräkning (2026-12-01, begärt: "ta bort de första mätvärdena,
 * hitta och exkludera avvikande mätningar").
 *
 * 1. De två första passagerna tas bort. Kamerans bakgrund och knackarens
 *    takt behöver ett par varv på sig, och var strecket är vid starten ska
 *    inte spela roll.
 * 2. Varvtiden uppskattas ur medianen av tidsavstånden nära medianen.
 * 3. Varje passage tilldelas ett varvnummer stegvis från en startpassage:
 *    ett avstånd som inte ligger nära ett helt antal varv (mer än 0,3 varv
 *    ifrån) är en falsk passage eller dubblett och tas bort, utan att flytta
 *    numreringen för resten. De fem första passagerna prövas som start, och
 *    den som håller ihop flest passager vinner.
 * 4. Varvtiden förfinas ur linjen (tid mot varvnummer) och tilldelningen
 *    görs om, två gånger.
 * 5. Varv långt från linjen (mer än 3 robusta standardavvikelser och mer än
 *    8 % av ett varv) tas bort och linjen räknas om.
 *
 * Prövat mot 300 konstgjorda mätningar per fall (2026-12-01): rent och med
 * knackningar ±80 ms lika bra som förut (95:e percentilen 0,03 resp. 0,16 %
 * fel); med falska passager mitt emellan varv 0,06 % mot förut 0,97 % och
 * 259 av 300 som inte gick att räkna; med skräp i början 0,06 mot 0,49 %;
 * allt samtidigt 0,10 mot 3,5 %. */
const SKIP_FIRST = 2;
const OFF_INTEGER = 0.3;

function assignRevs(t: number[], start: number, P: number) {
  const pts: { t: number; n: number }[] = [{ t: t[start], n: 0 }];
  let rejected = 0;
  let missed = 0;
  for (let i = start + 1; i < t.length; i++) {
    const last = pts[pts.length - 1];
    const ratio = (t[i] - last.t) / P;
    const k = Math.round(ratio);
    if (k < 1 || Math.abs(ratio - k) > OFF_INTEGER) {
      rejected++;
      continue;
    }
    if (k > 1) missed++;
    pts.push({ t: t[i], n: last.n + k });
  }
  return { pts, rejected, missed, start };
}

/** Varvtid ur tidpunkterna (sekunder) då strecket passerade.
 * null när underlaget inte räcker: färre än 6 användbara passager. */
export function revolutionsFrom(times: number[]): Revolutions | null {
  const all = [...times].sort((a, b) => a - b);
  const skipped = all.length >= 6 + SKIP_FIRST ? SKIP_FIRST : 0;
  const t = all.slice(skipped);
  if (t.length < 6) return null;
  const gaps = t.slice(1).map((x, i) => x - t[i]);
  const m = median(gaps);
  if (!(m > 0)) return null;
  const near = gaps.filter((g) => g > 0.6 * m && g < 1.6 * m);
  let P = near.length > 0 ? median(near) : m;

  let best: ReturnType<typeof assignRevs> | null = null;
  for (let s = 0; s < Math.min(5, t.length - 5); s++) {
    const a = assignRevs(t, s, P);
    if (!best || a.pts.length > best.pts.length) best = a;
  }
  if (!best || best.pts.length < 6) return null;
  for (let iter = 0; iter < 2; iter++) {
    P = linearFit(best.pts.map((p) => p.n), best.pts.map((p) => p.t)).slope;
    if (!(P > 0)) return null;
    best = assignRevs(t, best.start, P);
    if (best.pts.length < 6) return null;
  }

  let pts = best.pts;
  let rejected = best.rejected + best.start;
  for (let iter = 0; iter < 2; iter++) {
    const f = linearFit(pts.map((p) => p.n), pts.map((p) => p.t));
    const res = pts.map((p) => p.t - (f.intercept + f.slope * p.n));
    const mres = median(res);
    const mad = median(res.map((r) => Math.abs(r - mres))) * 1.4826;
    const lim = Math.max(3 * mad, 0.08 * f.slope);
    const keep = pts.filter((_, i) => Math.abs(res[i]) <= lim);
    if (keep.length === pts.length || keep.length < 6) break;
    rejected += pts.length - keep.length;
    pts = keep;
  }
  const { slope, residualSd } = linearFit(pts.map((p) => p.n), pts.map((p) => p.t));
  if (!(slope > 0)) return null;
  const jitterPct = (residualSd / slope) * 100;
  const used = pts.length;
  return {
    revs: pts[pts.length - 1].n - pts[0].n,
    seconds: pts[pts.length - 1].t - pts[0].t,
    period: slope,
    used,
    rejected,
    skipped,
    missed: best.missed,
    jitterPct,
    reliable: used >= 10 && rejected <= 0.2 * (used + rejected) && jitterPct <= 12,
  };
}

/** Minsta antal farter för en kalibrering. Med två går det alltid att dra en
 * linje, men inte att se om den stämmer; med tre syns en felmätning. */
export const MIN_SPEEDS = 3;

/** Bandets visningsenhet: min/km eller km/h. */
export type BeltUnit = "pace" | "kmh";

/** De fasta mätfarterna, km/h, i bandets enhet (2026-12-02, begärt).
 * 10–20 km/h med jämna mellanrum: stegtestet går 10–16 km/h, tröskel,
 * intervaller och tävlingsfart 15–20. Förut mättes bara 15–20, och
 * stegtestets lugna steg låg på linjen förlängd utanför mätningen. Fyra
 * farter visar också om bandet är rakt hela vägen. De jämna värdena skiljer
 * sig mellan enheterna: 4:40/km är 12,86 km/h, ett km/h-band ställs på 13. */
export function calibrationTargets(unit: BeltUnit): number[] {
  return unit === "pace" ? [3600 / 360, 3600 / 280, 3600 / 225, 3600 / 180] : [10, 13, 16, 20];
}

/** Enheten ett mätt band visar, gissad ur de inställda farterna: ett
 * min/km-band ger farter som 17,14 km/h (3:30), ett km/h-band jämna tiondelar. */
export function inferUnit(points: { setKmh: number }[]): BeltUnit {
  return points.some((p) => Math.abs(p.setKmh * 10 - Math.round(p.setKmh * 10)) > 0.01) ? "pace" : "kmh";
}

/** Mätfarterna som inte redan har en mätning inom 0,6 km/h. */
export function uncoveredTargets(points: { setKmh: number }[], unit: BeltUnit): number[] {
  return calibrationTargets(unit).filter((k) => !points.some((p) => Math.abs(p.setKmh - k) < 0.6));
}

/** Gränsen för vad som kan vara bandets eget fel (2026-11-28).
 *
 * Ett band kan gå mycket fel — 15–20 % har uppmätts och är just det
 * mätningen ska fånga, så det får aldrig avvisas som "troligen fel längd".
 * Det som stoppas är bara det som inte kan vara bandet: dubbla farten
 * (två streck, eller samma streck räknat två gånger per varv) eller halva
 * (varannan passage missad). Därför 40 %, långt från både 0 och 100 %. */
export const MAX_BELT_ERROR = 0.4;

/** Varför en uppmätt fart inte kan vara bandets eget fel. null = den kan det. */
export function pointProblem(setKmh: number, actualKmh: number): string | null {
  const err = actualKmh / setKmh - 1;
  if (Math.abs(err) <= MAX_BELT_ERROR) return null;
  return err > 0
    ? `Uppmätt ${(err * 100).toFixed(0)} % fortare än inställt. Det ser ut som att strecket räknats mer än en gång per varv – finns det fler streck eller märken på bandet?`
    : `Uppmätt ${(-err * 100).toFixed(0)} % långsammare än inställt. Det ser ut som att passager har missats – syns strecket tydligt varje varv?`;
}

/** Om linjen går att använda: ingen fart mellan 5:30 och 3:00/km hamnar
 * utanför MAX_BELT_ERROR. null = den går. */
export function calibrationProblem(c: { slope: number; intercept: number }): string | null {
  // Lutningen: ett band som ställs från 15 till 20 km/h måste gå märkbart
  // fortare. En nästan platt linje betyder att farterna mätts fel eller
  // skrivits in fel, inte att bandet är felkalibrerat.
  if (c.slope < 0.6 || c.slope > 1.4) {
    return "Farterna passar inte på en linje. Kontrollera att den inställda farten är rätt inskriven för varje mätning.";
  }
  for (const k of [10.9, 15, 20]) {
    if (Math.abs((c.slope * k + c.intercept) / k - 1) > MAX_BELT_ERROR) {
      return "Farterna passar inte på en linje. Kontrollera att den inställda farten är rätt inskriven för varje mätning.";
    }
  }
  return null;
}

/** Varför en mätning inte gick att räkna, i klartext. null = den gick. */
export function revolutionsProblem(times: number[]): string | null {
  if (times.length < 6) {
    return times.length === 0
      ? "Inga passager registrerades."
      : `Bara ${times.length} passager registrerades. Det behövs fler för att räkna varvtiden.`;
  }
  if (!revolutionsFrom(times)) return "För få passager passade ihop till hela varv. Kontrollera att remsan ligger längs bandet och att bara strecket syns i den.";
  return null;
}

export type CalibrationPoint = {
  /** Farten bandet var inställt på, km/h. */
  setKmh: number;
  /** Uppmätt fart, km/h. */
  actualKmh: number;
  revs: number;
  seconds: number;
  /** Mätningens kvalitet (robust varvräkning): använda och bortsorterade
   * passager, spridning i procent av varvtiden. Saknas för egna siffror. */
  used?: number;
  rejected?: number;
  jitterPct?: number;
  /** Hur varven räknades: kameran, knackningar, eller egna siffror (varv
   * och sekunder, till exempel med stoppur). "fart": verklig fart angiven
   * direkt, när den redan är känd (2026-12-05); revs och seconds är då 0. */
  method: "kamera" | "knack" | "egen" | "fart";
};

export type Calibration = {
  /** Verklig fart (tomt band) = slope · inställd + intercept, km/h. */
  slope: number;
  intercept: number;
  /** Verklig fart med löpare / verklig fart på tomt band. null = ej mätt. */
  loadedFactor: number | null;
};

/** Fart i km/h ur bandets längd och varvtid. */
export function kmhFrom(beltLengthCm: number, period: number): number {
  return (beltLengthCm / 100 / period) * 3.6;
}

/** Linjen genom mätpunkterna. Med en punkt: bara en procentsats (ingen
 * förskjutning), eftersom en linje inte går att lägga genom en punkt. */
export function fitCalibration(points: { setKmh: number; actualKmh: number }[]): {
  slope: number;
  intercept: number;
  /** Största avvikelse från linjen, km/h. null med färre än tre punkter. */
  maxResidualKmh: number | null;
} | null {
  if (points.length === 0) return null;
  if (points.length === 1 || new Set(points.map((p) => p.setKmh.toFixed(2))).size === 1) {
    const ratio = median(points.map((p) => p.actualKmh / p.setKmh));
    return { slope: ratio, intercept: 0, maxResidualKmh: null };
  }
  const { slope, intercept } = linearFit(
    points.map((p) => p.setKmh),
    points.map((p) => p.actualKmh),
  );
  const maxResidualKmh =
    points.length >= 3
      ? Math.max(...points.map((p) => Math.abs(slope * p.setKmh + intercept - p.actualKmh)))
      : null;
  return { slope, intercept, maxResidualKmh };
}

/** Verklig fart när bandet står på `setKmh`. */
export function actualKmh(c: Calibration, setKmh: number): number {
  return (c.slope * setKmh + c.intercept) * (c.loadedFactor ?? 1);
}

/** Vad bandet ska ställas på för att ge `wantedKmh` i verklig fart. */
export function setKmhFor(c: Calibration, wantedKmh: number): number {
  return (wantedKmh / (c.loadedFactor ?? 1) - c.intercept) / c.slope;
}

export const kmhToPace = (kmh: number) => 3600 / kmh;
export const paceToKmh = (secondsPerKm: number) => 3600 / secondsPerKm;

/** Bandets visade fart ur fritext: "4:00", "4.00" eller "4,00" är min/km,
 * "15", "15,5" eller "15.5 km/h" är km/h. null för allt annat. */
export function parseBeltSpeed(input: string): { kmh: number; unit: "pace" | "kmh" } | null {
  const s = input.trim().toLowerCase().replace(/\s*(km\/h|kmh|\/km|min\/km)$/, "");
  const pace = s.match(/^(\d{1,2})[:.,](\d{2})$/);
  if (pace && !/km\/h|kmh/.test(input.toLowerCase())) {
    const sec = Number(pace[1]) * 60 + Number(pace[2]);
    if (sec >= 150 && sec <= 900) return { kmh: paceToKmh(sec), unit: "pace" };
  }
  const num = s.match(/^(\d{1,2})(?:[.,](\d{1,2}))?$/);
  if (num) {
    const kmh = Number(`${num[1]}.${num[2] ?? "0"}`);
    if (kmh >= 4 && kmh <= 30) return { kmh, unit: "kmh" };
  }
  return null;
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function linearFit(x: number[], y: number[]): { slope: number; intercept: number; residualSd: number } {
  const n = x.length;
  const mx = x.reduce((a, b) => a + b, 0) / n;
  const my = y.reduce((a, b) => a + b, 0) / n;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    sxx += (x[i] - mx) ** 2;
    sxy += (x[i] - mx) * (y[i] - my);
  }
  const slope = sxx > 0 ? sxy / sxx : 0;
  const intercept = my - slope * mx;
  const ss = y.reduce((a, yi, i) => a + (yi - (slope * x[i] + intercept)) ** 2, 0);
  return { slope, intercept, residualSd: n > 2 ? Math.sqrt(ss / (n - 2)) : 0 };
}
