// Träningens tre växlar: distans, tröskel, intervall — var och en mätt mot
// adeptens egna trösklar.
//
// ── Varför den här indelningen ───────────────────────────────────────────
// Medeldistansträning består av tre olika jobb: bygga motorn (distans), höja
// farten som går att hålla (tröskel), och höja taket plus lära kroppen
// loppfarten (intervall). De ska ligga på tydligt åtskilda intensiteter —
// distans under LT1, tröskel mellan LT1 och LT2, intervall över LT2.
//
// När de glider ihop tränar man i praktiken bara en sak, oavsett vad passen
// heter. För Alice ligger tröskel- och intervallpassens medianpuls två slag
// isär (182 mot 184), och deras mittersta hälfter överlappar på 181–186.
// Det går inte att se i Intensitetsfördelningen, eftersom den bygger på
// Garmins zonhinkar och klockan aldrig skickar gränserna den räknade mot.
// Den här modulen använder bara puls och profilens trösklar.
//
// ── Varför aerob/anaerob inte duger ──────────────────────────────────────
// På 1500 m kommer ungefär fyra femtedelar av energin aerobt. En sådan
// indelning lägger nästan all träning i en låda, och — värre — slår ihop
// tröskel och VO2max-arbete, som är just det par som behöver hållas isär.

import type { TrainingSession } from "@/lib/sessions";
import { percentile } from "@/lib/stats-utils";
import { formatRaceTime, type PaceBasis } from "@/lib/race-pace";

export type GearKey = "distans" | "troskel" | "intervall";

export const GEAR_LABELS: Record<GearKey, string> = {
  distans: "Distans",
  troskel: "Tröskel",
  intervall: "Intervall",
};

export const GEAR_PURPOSE: Record<GearKey, string> = {
  distans: "Bygga motorn. Utdelningen kommer av tid på foten vid låg intensitet.",
  troskel: "Höja farten du kan hålla. Arbete mellan trösklarna, aldrig över.",
  intervall: "Höja taket och lära kroppen loppfarten. Ska ligga tydligt över LT2.",
};

/** Färgvariabel per växel: passtypens färg (--cat-*), samma som i
 * kalendern, dagvyn och Idag (2026-11-29). Växlarna hade förut zon- och
 * statusfärger — intervall i varningsrött — så samma passtyp hade en färg i
 * Form och en annan överallt annars, och statusfärgen betydde två saker. */
export const GEAR_COLOR_VAR: Record<GearKey, string> = {
  distans: "var(--cat-easy)",
  troskel: "var(--cat-threshold)",
  intervall: "var(--cat-interval)",
};

export type GearBand = { low: number; high: number };
export type GearStats = { p25: number; median: number; p75: number; n: number };

export type Gear = {
  key: GearKey;
  target: GearBand;
  /** null när perioden saknar underlag för växeln. */
  actual: GearStats | null;
  /** Andel av underlaget som hamnade över växelns tak, 0–1. null för
   * intervall, som inte har något meningsfullt tak, och i fartvyn. */
  shareOverCeiling: number | null;
};

/** En vy av samma tre växlar: puls eller fart. Axeln är alltid orienterad så
 * att hårdare arbete ligger till höger — i fartvyn betyder det att skalan
 * går från långsamt till snabbt, alltså fallande sekunder per kilometer. */
export type GearView = {
  gears: Gear[];
  axisMin: number;
  axisMax: number;
  /** Referenslinjer: LT1/LT2 i pulsvyn, tävlingsfart i fartvyn. */
  markers: { value: number; label: string }[];
  /** Var målbanden kommer ifrån — skrivs ut i UI:t. */
  source: string;
};

export type TrainingGears = {
  /** null när profilen saknar trösklar — fartvyn fungerar ändå. */
  hr: GearView | null;
  /** null när tävlingsfart saknas — då går fartmålen inte att härleda. */
  pace: GearView | null;
  lt1: number | null;
  lt2: number | null;
};

/** En repetition ur ett kvalitetspass, redan filtrerad på `split_type`. */
export type GearRep = {
  category: string;
  distanceMeters: number;
  durationSeconds: number;
  avgHr: number;
  /** Varvets maxpuls. Intervallrepens mått, se repHr. */
  maxHr: number | null;
  /** Snittpuls över varvets andra halva, ur pulskurvan. Reserv för tröskel. */
  secondHalfHr: number | null;
  /** Pulsen vid repets slut: snittet av de sista 10 sekunderna, ur
   * pulskurvan (activity_splits.hr_end). Repens mått sedan 2026-10-09. */
  endHr?: number | null;
  /** Passet repet hör till — grupperar repen per pass i intervallgrafen. */
  sessionId?: string;
  date?: string;
  sessionName?: string | null;
};

/* ------------------------- pulsen per repetition ------------------------ *
 * Varvets snittpuls underskattar arbetet: pulsen ligger efter i början av
 * varje rep. Mätt på Alices 147 kvalitetsrep juni–september 2026, medianer:
 *
 *                        snitt   andra halvan   max
 *   intervall 2–5 min     185        192        195
 *   tröskel   2–5 min     185        191        193
 *
 * Tröskel är ett jämnt arbete — andra halvans snitt är den nivå hon faktiskt
 * låg på när pulsen hunnit ikapp. Intervall mäts med maxpulsen (Fredriks
 * val 2026-09-29): på korta rep hinner pulsen aldrig plana ut, och toppen är
 * det som visar hur högt repet tog henne. Max är ett enda mätvärde och drar
 * uppåt jämfört med andra halvan (2–3 slag i medianen), så växlarna mäts
 * inte på samma sätt — det står utskrivet i UI:t.
 *
 * Saknas måttet (ingen pulskurva för tröskel, ingen maxpuls för intervall)
 * används varvets snittpuls, som tidigare. */
/* Sedan 2026-10-09 mäts både tröskel- och intervallrep med pulsen vid
 * repets SLUT (sista 10 s), på tränarens begäran — det är den puls han läser
 * av på klockan efter ett rep. På rep ≥ 90 s ligger den inom 1–2,5 slag från
 * andra halvan och max (uppmätt på Alices 1 466 rep). Saknas pulskurva faller
 * måttet tillbaka på det som gällde tidigare. */
export function repHr(r: GearRep): number {
  if (r.category === "interval") return r.endHr ?? r.maxHr ?? r.avgHr;
  if (r.category === "threshold") return r.endHr ?? r.secondHalfHr ?? r.avgHr;
  return r.avgHr;
}

/* Inkörningsrepen räknas inte (2026-10-09). Pulsen har inte hunnit upp på
 * passets första rep — rep 1 står för nästan hela pulsdriften i ett pass
 * (räknat från rep 2 är driften −2 till +1 slag). Intervall: de två första
 * repen bort, tröskel: det första. Alltid minst två rep kvar. Repen måste
 * ligga i tidsordning per pass, vilket de gör när de byggs ur varven. */
export const SKIP_FIRST_REPS: Record<string, number> = { interval: 2, threshold: 1 };

export function settledReps(reps: GearRep[]): GearRep[] {
  const bySession = new Map<string, GearRep[]>();
  const loose: GearRep[] = [];
  for (const r of reps) {
    if (!r.sessionId) {
      loose.push(r);
      continue;
    }
    bySession.set(r.sessionId, [...(bySession.get(r.sessionId) ?? []), r]);
  }
  const out: GearRep[] = [...loose];
  for (const rs of bySession.values()) {
    const skip = SKIP_FIRST_REPS[rs[0].category] ?? 0;
    out.push(...(rs.length - skip >= 2 ? rs.slice(skip) : rs));
  }
  return out;
}

/* Distans mäts per *pass* (ett distanspass har en intensitet), tröskel och
 * intervall per *varv* (ett intervallpass har en per repetition). Olika
 * enheter i samma diagram är avsiktligt, men måste skrivas ut i UI:t.
 *
 * Varvgolvet på 400 m finns för att snittpulsen ska hinna bli meningsfull:
 * på ett 200-metersryck ligger pulsen efter hela vägen och underskattar
 * ansträngningen. Följden är att jämförelsen mellan tröskel och intervall
 * snarast *underskattar* hur lika passen är. */
export const GEAR_MIN_REP_METERS = 400;
/* Tidsgolv utöver distansgolvet. Pulsen ligger efter i början av varje
 * repetition, och på ett snabbt 400-metersvarv hinner den aldrig ikapp — ett
 * inledande varv drar då ner snittet utan att säga något om intensiteten.
 * 60 sekunder är den punkt där avg_hr börjar beskriva arbetet i stället för
 * uppladdningen till det. */
export const GEAR_MIN_REP_SECONDS = 60;
export const GEAR_MIN_SESSION_SECONDS = 20 * 60;

/* Intervallrep har inget längdgolv (ändrat 2026-10-05, Fredriks val): alla
 * aktiva varv i ett intervallpass räknas, också 200 m och 30 s. Golven ovan
 * finns för att snittpulsen ska hinna ikapp, men intervall mäts med
 * maxpulsen. Kvar är ett golv mot oavsiktliga varvtryck: i produktionsdatan
 * låg tre aktiva varv på 6–7 s (30 m) och de kortaste riktiga repen på 14 s
 * ("10x15sek"), så 10 s skiljer dem åt. Med det stämmer antalet rep med
 * passnamnet på Alices intervallpass ("3x400m + 3x300m + 5x200m" ger 11). */
export const INTERVAL_MIN_REP_SECONDS = 10;

/* ------------------- uppvärmning och nerjogg i passet --------------------- *
 * När passet körs som ett Garmin-träningspass ligger uppvärmning och nerjogg
 * i samma aktivitet som repen, och Garmin märker dem som aktiva varv. De
 * räknades då som rep: "Tröskel 7x3min" fick 9 rep och lägsta värdet 166.
 *
 * Varken längd, fart eller puls ensamt skiljer dem från riktiga rep — mätt
 * på första och sista aktiva varvet i alla kvalitetspass 2026-10-05:
 *
 *   - Första repet har alltid lägre puls; pulsen har inte hunnit upp.
 *   - I blandade pass ("1200m tröskel + 10x150m") är tröskelrepet 1,4 gånger
 *     långsammare än sprintarna efter, precis som en uppvärmning.
 *
 * Det som skiljer: uppvärmning/nerjogg är minst 1,2 gånger långsammare än
 * passets övriga rep OCH antingen minst 8 minuter (alla 3 km-uppvärmningar och
 * 2 km-nerjoggar låg på 9–25 min) eller minst 8 slag lägre i snittpuls
 * (uppvärmning delad i kilometervarv). Riktiga långa förstarep — 1200 m och
 * 1600 m tröskel, 6 min — var alla under 6,5 min och låg -1 till +9 slag mot
 * resten. Bara varven i passets kanter prövas, upprepat så länge kanten
 * uppfyller regeln. */
const WARMUP_SLOWER_RATIO = 1.2;
const WARMUP_MIN_SECONDS = 8 * 60;
const WARMUP_HR_BELOW = 8;
/** Färre rep än så kvar ger ingen pålitlig jämförelse — då rörs inget. */
const WARMUP_MIN_REMAINING = 3;

type LapLike = { distanceMeters: number; durationSeconds: number; avgHr: number };

function isWarmupLike(edge: LapLike, others: LapLike[]): boolean {
  const paces = others
    .filter((o) => o.distanceMeters > 0)
    .map((o) => o.durationSeconds / o.distanceMeters);
  const hrs = others.map((o) => o.avgHr);
  const medPace = percentile(paces, 0.5);
  const medHr = percentile(hrs, 0.5);
  if (medPace == null || medHr == null || edge.distanceMeters <= 0) return false;
  const slower = edge.durationSeconds / edge.distanceMeters / medPace >= WARMUP_SLOWER_RATIO;
  return (
    slower &&
    (edge.durationSeconds >= WARMUP_MIN_SECONDS || edge.avgHr <= medHr - WARMUP_HR_BELOW)
  );
}

/** Tar bort uppvärmning och nerjogg som Garmin märkt som aktiva varv. `laps`
 * ska vara ett pass aktiva varv i tidsordning. */
export function trimWarmupCooldown<T extends LapLike>(laps: T[]): T[] {
  let from = 0;
  let to = laps.length; // exklusiv
  let changed = true;
  while (changed && to - from > WARMUP_MIN_REMAINING) {
    changed = false;
    if (isWarmupLike(laps[from], laps.slice(from + 1, to))) {
      from++;
      changed = true;
    }
    if (to - from > WARMUP_MIN_REMAINING && isWarmupLike(laps[to - 1], laps.slice(from, to - 1))) {
      to--;
      changed = true;
    }
  }
  return laps.slice(from, to);
}

/* ------------- uppvärmning och nerjogg ur vilovarven (2026-11-14) ----------- *
 * Samma regel som databasfunktionen merged_splits, så att dagvyn och
 * växlarna avgränsar uppvärmning och nerjogg likadant. Kanttrimningen ovan
 * missade Alice 2026-11-12: tre kilometervarv uppvärmning i 4:55 var bara
 * 1,10 gånger långsammare än medianen, eftersom uppvärmningen och nerjoggen
 * själva drog upp medianen — alla räknades som tröskelrep.
 *
 * Bara pass med minst två vilovarv. Före första vilan: allt före det sista
 * varv som är minst 1,15 gånger snabbare än varvet före är uppvärmning. Efter
 * sista vilan: från första varv som är minst 1,15 gånger långsammare är det
 * nerjogg. Varv under 100 m bryter aldrig. Uppmätt mot 316 kvalitetspass
 * (supabase/migrations/20261114120000_merged_splits_warmup.sql). */
const EDGE_PACE_RATIO = 1.15;
const EDGE_MIN_METERS = 100;

export type RawLap = {
  split_index: number;
  split_type: string | null;
  distance_meters: number | null;
  duration_seconds: number | null;
};

/** split_index för varven som är uppvärmning eller nerjogg enligt regeln. */
export function warmupCooldownLapIndexes(laps: RawLap[]): Set<number> {
  const out = new Set<number>();
  const sorted = [...laps].sort((a, b) => a.split_index - b.split_index);
  const isRest = (l: RawLap) => l.split_type === "rest";
  if (sorted.filter(isRest).length < 2) return out;
  const pace = (l: RawLap) =>
    (l.distance_meters ?? 0) > 0 && (l.duration_seconds ?? 0) > 0
      ? (l.duration_seconds as number) / (l.distance_meters as number)
      : null;
  const pair = (i: number) => {
    const a = sorted[i - 1];
    const b = sorted[i];
    if (a.split_type !== "active" || b.split_type !== "active") return null;
    if ((b.distance_meters ?? 0) < EDGE_MIN_METERS) return null;
    const pa = pace(a);
    const pb = pace(b);
    return pa != null && pb != null ? { pa, pb } : null;
  };

  const firstRest = sorted.findIndex(isRest);
  let lastBreak = -1;
  for (let i = 1; i < firstRest; i++) {
    const p = pair(i);
    if (p && p.pa / p.pb >= EDGE_PACE_RATIO) lastBreak = i;
  }
  for (let i = 0; i < lastBreak; i++) out.add(sorted[i].split_index);

  let lastRest = -1;
  sorted.forEach((l, i) => {
    if (isRest(l)) lastRest = i;
  });
  for (let i = lastRest + 2; i < sorted.length; i++) {
    const p = pair(i);
    if (p && p.pb / p.pa >= EDGE_PACE_RATIO) {
      for (let j = i; j < sorted.length; j++) out.add(sorted[j].split_index);
      break;
    }
  }
  return out;
}

/** Repen som räknas i en växel. Delad mellan växeldiagrammet och
 * intervallgrafen, så att de aldrig kan börja välja olika rep. */
export function isGearRep(r: GearRep, category: string): boolean {
  if (r.category !== category) return false;
  if (category === "interval") return r.durationSeconds >= INTERVAL_MIN_REP_SECONDS;
  return r.distanceMeters >= GEAR_MIN_REP_METERS && r.durationSeconds >= GEAR_MIN_REP_SECONDS;
}

/** Ett pass i en växels passgraf (intervall eller tröskel). */
export type GearSessionPeak = {
  sessionId: string;
  date: string;
  name: string | null;
  /** Medianen av passets repvärden (repHr) — samma mått som växeln. */
  hr: number;
  reps: number;
  low: number;
  high: number;
  /** Rep där växelns mått saknades och varvets snittpuls användes. */
  fallbackReps: number;
};

/* Passgraferna ska visa samma värde som växeldiagrammet, bara uppdelat per
 * pass. Växeldiagrammet tar medianen av alla rep i växeln (repHr) under
 * perioden; här tas medianen av varje pass egna rep, ur samma urval
 * (isGearRep), med inkörningsrepen bortstrukna (settledReps). Måttet är
 * slutpulsen, se repHr. */
export function gearSessionPeaks(
  reps: GearRep[],
  category: "interval" | "threshold",
): GearSessionPeak[] {
  const bySession = new Map<string, GearRep[]>();
  for (const r of settledReps(reps.filter((x) => isGearRep(x, category)))) {
    if (!r.sessionId || !r.date) continue;
    bySession.set(r.sessionId, [...(bySession.get(r.sessionId) ?? []), r]);
  }
  return [...bySession.entries()]
    .map(([sessionId, rs]) => {
      const values = rs.map(repHr);
      return {
        sessionId,
        date: rs[0].date as string,
        name: rs[0].sessionName ?? null,
        hr: Math.round(percentile(values, 0.5) as number),
        reps: values.length,
        // Andra halvans snitt har decimaler; grafen visar hela slag.
        low: Math.round(Math.min(...values)),
        high: Math.round(Math.max(...values)),
        fallbackReps: rs.filter((r) => r.endHr == null).length,
      };
    })
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/* Högsta puls per intervallpass (2026-11-21, begärt av tränaren).
 *
 * I stället för medianen av repens slutpuls: den högsta pulsen under passets
 * arbetsrep — det högsta varvet (activity_splits.max_hr) bland repen.
 * Alla rep räknas, också de två första: frågan är hur högt pulsen nådde,
 * inte var den låg när den hunnit upp.
 *
 * Ur repen och inte ur passets egen maxpuls: mätt mot Alices åtta
 * intervallpass sep–nov 2026 var de samma i sju, men 2026-10-20 låg
 * klockans max (195) utanför repen, i uppvärmning eller nerjogg, medan
 * repen nådde 193. Uppvärmningens stegringar ska inte räknas som passets
 * topp. Värdena låg 193–196 mot medianen av slutpulsen 183–192.
 *
 * `low`/`high` blir spannet för repens högsta puls, så att strecket i
 * grafen visar hur jämnt pulsen nådde upp. */
export function intervalSessionMaxima(reps: GearRep[]): GearSessionPeak[] {
  const bySession = new Map<string, GearRep[]>();
  for (const r of reps.filter((x) => isGearRep(x, "interval"))) {
    if (!r.sessionId || !r.date) continue;
    bySession.set(r.sessionId, [...(bySession.get(r.sessionId) ?? []), r]);
  }
  return [...bySession.entries()]
    .map(([sessionId, rs]) => {
      const values = rs.map((r) => r.maxHr ?? r.endHr ?? r.avgHr);
      return {
        sessionId,
        date: rs[0].date as string,
        name: rs[0].sessionName ?? null,
        hr: Math.round(Math.max(...values)),
        reps: values.length,
        low: Math.round(Math.min(...values)),
        high: Math.round(Math.max(...values)),
        fallbackReps: rs.filter((r) => r.maxHr == null).length,
      };
    })
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/** Marginal under LT1 för distansmålet, samma som lib/easy-discipline.ts. */
const EASY_LOWER_MARGIN = 25;
const EASY_UPPER_MARGIN = 8;

/* ------------------------- fartmålen ------------------------------------ *
 * Fartbanden härleds ur tävlingsfarten (lib/race-pace.ts), inte ur pulsen.
 * Två skäl:
 *
 *  1. Att härleda dem ur hennes eget utfall går inte. Farten på tröskel- och
 *     intervallvarv är i praktiken densamma oavsett om pulsen låg i bandet
 *     eller inte (3:41–4:00 mot 3:43–3:57 per km), och för distans finns bara
 *     en handfull pass med puls i målbandet. Utfallet bär alltså ingen
 *     information om vilken fart som hör till vilken växel.
 *  2. Tävlingsfarten är *oberoende av trösklarna*. När LT1 och LT2 är
 *     skattade värden ger fartvyn en andra, fristående bild av samma fråga.
 *
 * Multiplarna är konvention, inte naturlag, och skrivs ut i UI:t. De är
 * kalibrerade mot 1500 m som referensgren; för en 800-löpare blir de för
 * snabba och bör då läsas som en grov riktning.                            */
export const PACE_MULTIPLIERS: Record<GearKey, [number, number]> = {
  // Lugn distans: klart långsammare än tröskel. Undre gränsen 1,70 ligger
  // där Alices egen puls faktiskt hamnar i målbandet (under 5:30/km).
  distans: [1.7, 1.95],
  // Tröskelfart, strax långsammare än 3000-fart.
  troskel: [1.15, 1.27],
  // Från 1500-fart till VO2max-fart. Bandet är brett med flit: växeln
  // rymmer både 400:or i loppfart och 1000:or i 3000-fart, och ett smalt
  // band hade underkänt de längre repetitionerna för att de är långsammare
  // än 1500-farten — vilket de ska vara. Den repspecifika jämförelsen görs
  // i stället per passtyp under Passkvalitet, som känner varvlängden.
  intervall: [0.95, 1.18],
};

/** Intervallmålets tak när maxpuls saknas: LT2 + 17 slag. */
const INTERVAL_SPAN_WITHOUT_MAX = 17;
/** Andel av maxpuls som övre gräns när den finns — över det är det lopp. */
const INTERVAL_CEILING_FRACTION = 0.97;

function statsFrom(values: number[]): GearStats | null {
  if (values.length < 4) return null;
  const p25 = percentile(values, 0.25);
  const median = percentile(values, 0.5);
  const p75 = percentile(values, 0.75);
  if (p25 == null || median == null || p75 == null) return null;
  return {
    p25: Math.round(p25),
    median: Math.round(median),
    p75: Math.round(p75),
    n: values.length,
  };
}

function buildView(
  values: Record<GearKey, number[]>,
  targets: Record<GearKey, GearBand>,
  ceilings: Record<GearKey, number | null>,
  markers: { value: number; label: string }[],
  source: string,
  /** Fartaxeln går från långsamt till snabbt, alltså fallande värden. */
  descending = false,
): GearView | null {
  const gears: Gear[] = (["distans", "troskel", "intervall"] as GearKey[]).map((key) => {
    const vals = values[key];
    const ceiling = ceilings[key];
    return {
      key,
      target: targets[key],
      actual: statsFrom(vals),
      shareOverCeiling:
        ceiling != null && vals.length > 0
          ? vals.filter((v) => (descending ? v < ceiling : v > ceiling)).length / vals.length
          : null,
    };
  });
  if (gears.every((g) => g.actual == null)) return null;

  const all = [
    ...gears.flatMap((g) => [g.target.low, g.target.high]),
    ...gears.flatMap((g) => (g.actual ? [g.actual.p25, g.actual.p75] : [])),
    ...markers.map((m) => m.value),
  ];
  const pad = (Math.max(...all) - Math.min(...all)) * 0.08;
  return {
    gears,
    axisMin: Math.min(...all) - pad,
    axisMax: Math.max(...all) + pad,
    markers,
    source,
  };
}

export function computeTrainingGears(
  sessions: TrainingSession[],
  reps: GearRep[],
  lt1Hr: number | null,
  lt2Hr: number | null,
  maxHr: number | null,
  paceBasis: PaceBasis | null,
): TrainingGears | null {
  /* Vyerna byggs oberoende av varandra. Pulsvyn kräver båda trösklarna — att
   * skatta den ena ur den andra hade gett band byggda på en gissning, och
   * hela poängen är att de är personliga. Fartvyn kräver i stället en
   * måltid eller ett resultat. En löpare som har det ena men inte det andra
   * ska få den vy som går att räkna fram, inte ingen vy alls. */
  const hasThresholds = lt1Hr != null && lt2Hr != null && lt1Hr > 0 && lt2Hr > lt1Hr;

  const easySessions = sessions.filter(
    (s) =>
      (s.category === "easy" || s.category === "long_run") &&
      s.durationSeconds >= GEAR_MIN_SESSION_SECONDS &&
      s.distanceMeters > 2000,
  );

  const keepRep = isGearRep;
  // Samma urval som passgraferna: inkörningsrepen räknas inte.
  reps = settledReps(reps.filter((r) => isGearRep(r, r.category)));

  /* ---------------------------- pulsvyn ---------------------------------- */
  const hrValues: Record<GearKey, number[]> = {
    distans: easySessions.filter((s) => s.avgHr && s.avgHr > 0).map((s) => s.avgHr as number),
    troskel: reps.filter((r) => keepRep(r, "threshold")).map(repHr),
    intervall: reps.filter((r) => keepRep(r, "interval")).map(repHr),
  };

  const intervalCeiling = maxHr
    ? Math.round(maxHr * INTERVAL_CEILING_FRACTION)
    : (lt2Hr ?? 0) + INTERVAL_SPAN_WITHOUT_MAX;

  const hr = hasThresholds
    ? buildView(
        hrValues,
        {
          distans: { low: (lt1Hr as number) - EASY_LOWER_MARGIN, high: (lt1Hr as number) - EASY_UPPER_MARGIN },
          troskel: { low: lt1Hr as number, high: lt2Hr as number },
          intervall: { low: lt2Hr as number, high: Math.max(intervalCeiling, (lt2Hr as number) + 6) },
        },
        // Taket per växel. Intervall har inget: ett varv över LT2 gör precis
        // vad det ska.
        { distans: lt1Hr as number, troskel: lt2Hr as number, intervall: null },
        [
          { value: lt1Hr, label: "LT1" },
          { value: lt2Hr, label: "LT2" },
        ],
        "Banden kommer ur aerob och anaerob tröskel i din profil.",
      )
    : null;

  /* ---------------------------- fartvyn ---------------------------------- */
  const paceOf = (r: GearRep) => r.durationSeconds / (r.distanceMeters / 1000);
  const racePacePerKm = paceBasis?.perKm ?? null;
  const pace = racePacePerKm && paceBasis
    ? buildView(
        {
          distans: easySessions.map((s) => s.durationSeconds / (s.distanceMeters / 1000)),
          troskel: reps.filter((r) => keepRep(r, "threshold")).map(paceOf),
          intervall: reps.filter((r) => keepRep(r, "interval")).map(paceOf),
        },
        {
          distans: {
            low: racePacePerKm * PACE_MULTIPLIERS.distans[0],
            high: racePacePerKm * PACE_MULTIPLIERS.distans[1],
          },
          troskel: {
            low: racePacePerKm * PACE_MULTIPLIERS.troskel[0],
            high: racePacePerKm * PACE_MULTIPLIERS.troskel[1],
          },
          intervall: {
            low: racePacePerKm * PACE_MULTIPLIERS.intervall[0],
            high: racePacePerKm * PACE_MULTIPLIERS.intervall[1],
          },
        },
        // I fartvyn är felet att springa för *fort* på distans och tröskel:
        // taket är bandets snabba kant, och `descending` vänder jämförelsen.
        {
          distans: racePacePerKm * PACE_MULTIPLIERS.distans[0],
          troskel: racePacePerKm * PACE_MULTIPLIERS.troskel[0],
          intervall: null,
        },
        [{ value: racePacePerKm, label: paceBasis.kind === "mal" ? "Målfart" : "Tävlingsfart" }],
        paceSource(paceBasis),
        true,
      )
    : null;

  if (hr == null && pace == null) return null;
  return { hr, pace, lt1: lt1Hr, lt2: lt2Hr };
}

/** Var fartbanden kommer ifrån, som en mening. Basen ska alltid vara synlig:
 * ett målbanden-system som tyst byter referens mellan mål och personbästa är
 * omöjligt att lita på. */
function paceSource(basis: PaceBasis): string {
  const time = formatRaceTime(basis.seconds);
  const event = `${basis.distanceMeters} m`;
  const converted =
    basis.distanceMeters === 1500
      ? ""
      : ` (motsvarar ${formatRaceTime(basis.equivalent1500)} på 1500 m)`;
  return basis.kind === "mal"
    ? `Banden härleds ur ditt mål ${time} på ${event}${converted} — alltså oberoende av trösklarna.`
    : `Banden härleds ur ditt bästa resultat ${time} på ${event}${converted}. Sätt en måltid under Inställningar så utgår de från den i stället.`;
}

/* ------------------------------- domar ----------------------------------- */

/** Formaterar sekunder per kilometer som m:ss. */
export function formatPacePerKm(secondsPerKm: number): string {
  const m = Math.floor(secondsPerKm / 60);
  const sec = Math.round(secondsPerKm - m * 60);
  return sec === 60 ? `${m + 1}:00` : `${m}:${String(sec).padStart(2, "0")}`;
}

/** Hur nära varandra tröskel och intervall ligger, i vyns egen enhet.
 * `null` när någon av dem saknar underlag. Det är växeldiagrammets
 * huvudtal: är skillnaden liten tränas samma sak två gånger i veckan under
 * olika namn. Beloppet, inte tecknet — fartvyn räknar åt andra hållet. */
export function gearSeparation(view: GearView): number | null {
  const t = view.gears.find((x) => x.key === "troskel")?.actual;
  const i = view.gears.find((x) => x.key === "intervall")?.actual;
  if (!t || !i) return null;
  return Math.abs(i.median - t.median);
}

/* Domarna beskriver, de dömer inte.
 *
 * Varje tal här vilar på trösklarna i profilen, och de kan vara satta några
 * slag fel. "Det är intervallarbete, inte tröskel" lät som ett konstaterande
 * när det i själva verket var en slutsats med ett villkor. Texterna namnger
 * därför villkoret, och där det finns två rimliga förklaringar nämns båda —
 * att träningen ligger fel ELLER att tröskeln gör det. */
export function gearVerdict(gear: Gear, lt1: number, lt2: number): string {
  const a = gear.actual;
  if (!a) return "För lite underlag i perioden för att säga något.";
  const pct = gear.shareOverCeiling != null ? Math.round(gear.shareOverCeiling * 100) : null;

  switch (gear.key) {
    case "distans":
      return a.median > lt1
        ? `Medianpuls ${a.median} mot aerob tröskel ${lt1} — ${pct} % av passen ligger över. Värt att titta närmare på.`
        : `Medianpuls ${a.median}, under aerob tröskel ${lt1}. Ser ut att ligga rätt.`;
    case "troskel":
      return pct != null && pct >= 25
        ? `${pct} % av varven ligger över ${lt2}. Stämmer tröskeln liknar passen mer intervall än tröskel.`
        : `Slutpuls per rep, median ${a.median}, inom bandet ${lt1}–${lt2}.`;
    case "intervall":
      return a.median >= lt2
        ? `Slutpuls per rep, median ${a.median}, över anaerob tröskel ${lt2}.`
        : `Slutpuls per rep, median ${a.median}, under anaerob tröskel ${lt2}.`;
  }
}

