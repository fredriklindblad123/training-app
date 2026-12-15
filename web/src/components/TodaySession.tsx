import { formatKm } from "@/lib/format";
import { BeltForPass } from "@/components/BeltForPass";
import { TreadmillBadge, isTreadmillPass } from "@/components/TreadmillBadge";
import type { BandOption } from "@/lib/treadmill-options";
import Link from "next/link";
import { pairPlanDone } from "@/lib/pair-plan";
import { planGap, type GapThresholds, type RepStats } from "@/lib/plan-gap";
import { PlanGapCompact } from "@/components/PlanGapTable";
import { SessionComments } from "@/components/ui/SessionComments";
import type { BandSource } from "@/lib/zone-sources";
import { CATEGORY_LABELS, categoryColorVar, isActivityCategory } from "@/lib/categories";
import { WORKOUT_LABELS, workoutTypeColorVar, type WorkoutType } from "@/lib/planning";
import { describePlannedWorkout, type RepGroupLike } from "@/lib/workout-summary";
import { LinkPending } from "@/components/ui/LinkPending";
import { type SplitRow } from "@/components/SessionDetail";
import { LapSections, type LapActivity } from "@/components/LapSections";
import type { SessionReview } from "@/lib/session-review";

/* Dagens pass, överst på adeptens dashboard. Rubriken hette "Idag" fram
 * till 2026-09-15.
 *
 * Det här är den första frågan en löpare har när hon öppnar appen: vad ska
 * jag göra idag, eller vad blev det av det jag gjorde? Kortet låg tidigare
 * längst NED på sidan, under tre ringsektioner och statusrutan — man fick
 * scrolla förbi allt som besvarar långsiktiga frågor för att nå den enda som
 * gäller nu. Flyttat överst 2026-09-15 på uttrycklig begäran.
 *
 * Kortet visar både planerat och genomfört, och det är avsiktligt att båda
 * ryms: mitt på dagen är det vanliga läget att passet är ordinerat men inte
 * kört, och på kvällen att det är kört. Ett kort som bara visade det ena hade
 * varit tomt halva tiden.
 *
 * Hela kortet är en länk till dagen i kalendern — där man loggar, rättar och
 * skriver om passet. Att göra kortet klickbart i stället för att lägga en
 * liten länk i hörnet: den som vill till dagvyn siktar på passet, inte på
 * ordet "öppna".
 */

export type TodayPlanned = {
  id: string;
  slot: number | null;
  workout_type: string;
  title: string | null;
  target_distance_meters: number | null;
  target_duration_seconds: number | null;
  target_pace_seconds_per_km?: number | null;
  planned_rep_groups: RepGroupLike[] | null;
  /** Tränarens text till löparen. Det enda på skärmen som är skrivet av en
   * människa till just den här personen — därför står den framme. */
  description: string | null;
};

export type TodayDone = {
  id: string;
  category: string;
  name: string | null;
  /** Starttid, "17:23". */
  startTime?: string | null;
  /** Löparens kommentarer på passet i Garmin Connect. */
  comments?: string[];
  distanceMeters: number;
  durationSeconds: number;
  avgHr: number | null;
  /** Sekunder i zon 1–5, från klockan. */
  zoneSeconds: [number, number, number, number, number];
  /** Sekunder i uppmätta zoner, null utan pulskurva/uppmätt uppsättning. */
  labZoneSeconds: [number, number, number, number, number] | null;
  /** Varven, när passet har några. Tomt för ett distanspass. */
  splits: SplitRow[];
  /** "Så gick passet" — samma läsning som dagvyn. null när underlaget inte
   * räcker; då visas ingenting hellre än en gissning. */
  review?: SessionReview | null;
  /** Uppvärmning och nerjogg i ett tröskelpass, räknade som distans
   * (lib/quality-split.ts). Saknas för andra pass. */
  easy?: { meters: number; seconds: number } | null;
  /** Repen i passets huvudaktivitet, för plan mot utfall (lib/plan-gap.ts). */
  reps?: RepStats | null;
};

/** Dagens kulör: det planerade passets typ i första hand, annars det
 * genomförda. Vila, test och häck saknar kategorifärg och ger null.
 *
 * Exporterad eftersom HELA dashboarden färgas av den sedan 2026-09-16, inte
 * bara det här kortet — sidan sätter --day-accent ur samma funktion. Två
 * kopior av regeln hade oundvikligen glidit isär, och då hade sidan och
 * kortet visat olika färger för samma dag. */
export function dayAccent(
  planned: { workout_type: string }[],
  done: { category: string }[],
): string | null {
  return (
    (planned[0] ? workoutTypeColorVar(planned[0].workout_type) : null) ??
    (done[0] && isActivityCategory(done[0].category) ? categoryColorVar(done[0].category) : null)
  );
}

export function TodaySession({
  planned,
  done,
  href,
  thresholds = null,
  bands = [],
  plannedBands = {},
  laps = [],
  lapFloor = null,
  children,
}: {
  /** Dagens varvtabell, samma som dagvyns (lib/day-laps.ts). */
  laps?: LapActivity[];
  lapFloor?: number | null;
  /** Mätta löpband att välja för dagens pass (lib/treadmill-options.ts). */
  bands?: BandOption[];
  /** Valt band per planerat pass, id → band-id. */
  plannedBands?: Record<string, string>;
  /** Visas i samma ram ovanför passet — veckoremsan på Idag. */
  children?: React.ReactNode;
  /** Löparens trösklar, för pulsraden i plan mot utfall. */
  thresholds?: GapThresholds | null;
  planned: TodayPlanned[];
  done: TodayDone[];
  /** Trösklarna för banden ur LT1/LT2, se lib/zone-sources.ts. */
  labSet?: BandSource | null;
  /** Dagens datum i kalendern. */
  href: string;
}) {
  const empty = planned.length === 0 && done.length === 0;
  const gapFor = (p: TodayPlanned, d: TodayDone) =>
    planGap(
      {
        workout_type: p.workout_type,
        target_distance_meters: p.target_distance_meters,
        target_duration_seconds: p.target_duration_seconds,
        target_pace_seconds_per_km: p.target_pace_seconds_per_km ?? null,
      },
      { distanceMeters: d.distanceMeters, seconds: d.durationSeconds, avgHr: d.avgHr },
      d.reps ?? null,
      thresholds ?? { lt1: null, lt2: null, measured: true },
    );
  return (
    /* Rubriken står UTANFÖR kortet, som i sektionerna nedanför (flyttad
       2026-09-15). Den låg tidigare inuti, vilket gav sidan två sorters
       rubriker: en fristående ovanför ett rutnät och en inbakad i en ruta.
       Samma sektionsskal som Status och nyckeltalen redan använder. */
    <section className="flex flex-col gap-3">
      {/* Med veckan i ramen (Idag) står rubriken inne i kortet, ovanför
          passet — utanför hade den stått ovanför veckan. */}
      <h2
        className={
          children
            ? "sr-only"
            : "display text-xs font-semibold tracking-[0.08em] text-[var(--ink-3)] uppercase"
        }
      >
        Dagens pass
      </h2>

      {/* Passets färg bär HELA kortet, inte en tre pixlar bred remsa i kanten.
          Typen ska gå att läsa innan man läst ett enda ord — intervall är
          laddat, distans lugnt, vila nästan ingenting.
          Kulören kommer ur samma --cat-*-token som resten av appen och blandas
          mot ytan med color-mix, så den följer med i mörkt läge automatiskt i
          stället för att lysa. */}
      {/* En ram för veckan och dagen (2026-11-24, begärt): veckoremsan och
          passkortet är två länkar i samma kort — veckan överst sedan
          2026-11-27 (begärt), så att dagen läses i sin vecka. */}
      <div className="overflow-hidden rounded-[14px] border border-[var(--line)] bg-[var(--surface)]">
      {children && <div className="border-b border-[var(--line)]">{children}</div>}
      <Link
        href={href}
        /* Platt kort sedan 2026-11-21 (ny UX): passtypen bärs av en prick
           vid rubriken, inte av en färgad toning över kortet. */
        className="relative flex flex-col gap-3 p-4 transition-colors hover:bg-[var(--surface-raised)]"
      >
        {children && (
          <span aria-hidden className="display text-xs font-semibold tracking-[0.08em] text-[var(--ink-3)] uppercase">
            Dagens pass
          </span>
        )}
        {/* Tomt läge sägs rakt ut. En vilodag är ett giltigt svar på "vad ska
            jag göra idag", och ska inte se ut som att något saknas. */}
        {empty && (
          <p className="text-sm text-[var(--ink-3)]">
            Inget pass planerat eller loggat idag.
          </p>
        )}

        {/* Plan och utfall pass för pass (2026-11-21): planen till vänster,
            det genomförda till höger på samma rad, och "Så gick passet"
            och kommentaren i full bredd under paret. Förut alla planerade
            först och alla genomförda sedan — med två pass samma dag fick
            man para ihop dem själv. */}
        {pairPlanDone(planned, done, (p) => p.workout_type, (d) => d.category).map(({ plan: p, done: d }, i) => {
          const pLabel = p ? (WORKOUT_LABELS[p.workout_type as WorkoutType] ?? p.workout_type) : null;
          const detail = p ? describePlannedWorkout(p) : null;
          const comment = p ? (p.description ?? "").trim() : "";
          const dLabel = d ? (isActivityCategory(d.category) ? CATEGORY_LABELS[d.category] : (d.name ?? "Pass")) : null;
          const dMin = d ? Math.round(d.durationSeconds / 60) : 0;
          const otherType = p && d && p.workout_type !== d.category && !(p.workout_type === "long_run" && d.category === "easy");
          const gap = p && d ? gapFor(p, d) : null;
          return (
            <div key={`${p?.id ?? "x"}-${d?.id ?? "y"}`} className={`flex flex-col gap-2 ${i > 0 ? "border-t border-[var(--line)] pt-3" : ""}`}>
              {d ? (
                /* Genomfört: utfallet är huvudsaken, planen en liten rad
                   (2026-11-21, begärt — en markering räcker). */
                <div className="flex flex-col gap-1">
                  {/* Bara titeln när den finns: den rymmer oftast redan repen,
                      och titel + rep + mål blev en rad som bröts i tre. */}
                  <span className="line-clamp-1 text-xs text-[var(--ink-3)]">
                    {p
                      ? `Planerat: ${p.title ?? [pLabel, detail].filter(Boolean).join(" · ")}${otherType ? " — blev en annan passtyp" : ""}`
                      : "Inte planerat"}
                  </span>
                  <span className="flex items-center gap-2">
                    <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: isActivityCategory(d.category) ? categoryColorVar(d.category) : "var(--ink-3)" }} />
                    <span className="display text-[1.375rem] leading-tight font-bold text-[var(--foreground)]">{dLabel}</span>
                  </span>
                  {/* Vad som faktiskt gjordes, som i dagvyn (2026-11-30): utan
                      namnet syntes bara kategorin, och en gjord alternativ-
                      träning ("Inomhuscykling") såg ut som bara planen. */}
                  {d.name && d.name.trim().toLowerCase() !== (dLabel ?? "").toLowerCase() && (
                    <span className="pl-[1.125rem] text-sm text-[var(--ink-2)]">
                      {d.name.trim()}
                      {d.startTime ? ` · kl ${d.startTime}` : ""}
                    </span>
                  )}
                  {/* Med plan mot utfall står distans och tid redan i rutorna. */}
                  {!gap && (
                    <span className="tabular text-[0.9375rem] text-[var(--ink-2)]">
                      {[d.distanceMeters > 0 ? formatKm(d.distanceMeters) : null, dMin > 0 ? `${dMin} min` : null].filter(Boolean).join(" · ")}
                    </span>
                  )}
                  {gap && (
                    <div className="mt-2">
                      <PlanGapCompact gap={gap} />
                    </div>
                  )}
                </div>
              ) : p ? (
                /* Inte genomfört (än): planen är huvudsaken. */
                <div className="flex flex-col gap-1">
                  <span className="flex items-center gap-2">
                    {/* Ring, inte fylld prick: passet är inte gjort än
                        (PassMarker, samma språk som veckoremsan). */}
                    <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ border: `2px solid ${workoutTypeColorVar(p.workout_type) ?? "var(--ink-3)"}` }} />
                    <span className="display text-[1.375rem] leading-tight font-bold text-[var(--foreground)]">{p.title ?? pLabel}</span>
                  </span>
                  {isTreadmillPass(`${p.title ?? ""} ${p.description ?? ""}`, p.id in plannedBands) && (
                    <TreadmillBadge bandName={bands.find((b) => b.id === plannedBands[p.id])?.name} />
                  )}
                  <span className="tabular text-[0.9375rem] text-[var(--ink-2)]">
                    {[p.title ? pLabel : null, detail].filter(Boolean).join(" · ")}
                  </span>
                  {comment && <p className="line-clamp-3 text-sm leading-snug text-[var(--ink-2)]">{comment}</p>}
                  <span className="text-xs text-[var(--ink-3)]">
                    {p.workout_type === "strength" ? "Planerat · inte loggat med klockan" : "Planerat · inte gjort ännu"}
                  </span>
                </div>
              ) : null}
              {d && (d.review || (d.comments && d.comments.length > 0)) && (
                <div className="flex flex-col gap-1.5 rounded-[10px] px-3 py-2.5" style={{ backgroundColor: "var(--surface-insight)" }}>
                  {d.review && (
                    <>
                      <span className="display text-[0.6875rem] font-semibold tracking-[0.09em] text-[var(--ink-3)] uppercase">Så gick passet</span>
                      {/* Neutral färg (B4): rubriken beskriver passet, den är inget betyg. */}
                      <p className="text-sm font-medium text-[var(--foreground)]">{d.review.headline}</p>
                    </>
                  )}
                  {d.comments && d.comments.length > 0 && <SessionComments comments={d.comments} />}
                </div>
              )}
            </div>
          );
        })}

        {/* Länktexten sist och högerställd, där KPI-korten har sin
            utfällningspil. Den satt tidigare uppe bredvid rubriken, men
            rubriken bor inte i kortet längre — och nedre högra hörnet är
            redan den plats där dashboardens kort säger "det finns mer här". */}
        <span className="display flex items-center justify-end text-xs text-[var(--ink-3)]">
          Öppna i kalendern
          <LinkPending />
        </span>
      </Link>
      {/* Varven och resten av läsningen, utfällbart (2026-11-29, begärt).
          Utanför länken: en utfällning inuti en länk navigerar bort. */}
      {done.length > 0 && (laps.length > 0 || done.some((d) => d.review || (d.easy && d.easy.meters > 0))) && (
        <details className="group border-t border-[var(--line)]">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between px-4 text-sm text-[var(--foreground)] [&::-webkit-details-marker]:hidden">
            {laps.length > 0 ? "Varv och detaljer" : "Detaljer"}
            <span aria-hidden className="text-[var(--ink-3)] transition-transform group-open:rotate-90">›</span>
          </summary>
          <div className="flex flex-col gap-3 px-4 pb-4">
            {pairPlanDone(planned, done, (p) => p.workout_type, (d) => d.category)
              .filter(({ done: d }) => d)
              .map(({ plan: p, done: d }) => {
                const g = p && d ? gapFor(p, d) : null;
                const lines = [...(d!.review?.lines ?? [])];
                if (lines.length === 0 && !d!.review?.caveat && !g?.note) return null;
                return (
                  <div key={d!.id} className="flex flex-col gap-1 text-sm text-[var(--ink-2)]">
                    {lines.map((line, li) => (
                      <p key={li}>{line}</p>
                    ))}
                    {d!.review?.caveat && <p className="text-xs text-[var(--ink-3)]">{d!.review.caveat}</p>}
                    {g?.note && <p className="text-xs text-[var(--ink-3)]">{g.note}</p>}
                  </div>
                );
              })}
            {/* Samma varvtabell som dagvyn (components/LapSections.tsx). */}
            {laps.length > 0 && <LapSections activities={laps} floor={lapFloor} />}
          </div>
        </details>
      )}
      {/* Löpband för de pass som inte är gjorda än (2026-11-29). Utanför
          länken: en väljare inuti en länk navigerar bort vid varje tryck. */}
      {pairPlanDone(planned, done, (p) => p.workout_type, (d) => d.category)
          .filter(
            ({ plan, done: d }) =>
              plan &&
              !d &&
              plan.workout_type !== "rest",
          )
          .map(({ plan }) => (
            <div key={plan!.id} className="flex flex-col gap-2 border-t border-[var(--line)] px-4 py-3">
              {/* Löparen justerar sitt eget pass i dagvyn (2026-11-29). */}
              <a href={`${href}#pass-${plan!.id}`} className="self-start text-sm text-[var(--ink-2)] underline underline-offset-2">
                Passets innehåll
              </a>
              <BeltForPass
                plannedId={plan!.id}
                targetPace={plan!.target_pace_seconds_per_km ?? null}
                bands={bands}
                chosenId={plannedBands[plan!.id] || null}
                onTreadmill={plan!.id in plannedBands}
                passText={`${plan!.title ?? ""} ${plan!.description ?? ""}`}
              />
            </div>
          ))}
      </div>
    </section>
  );
}
