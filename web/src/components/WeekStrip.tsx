import Link from "next/link";
import { PassMarker } from "@/components/PassMarker";
import { pairPlanDone } from "@/lib/pair-plan";
import { SV_WEEKDAYS_SHORT } from "@/lib/calendar-utils";

/* Veckan i en remsa, direkt under dagens pass.
 *
 * Veckan fanns bara som en textlänk längst ner på dashboarden — efter status,
 * form och belastning. Men frågan "hur ser resten av veckan ut" kommer direkt
 * efter "vad gör jag idag", inte sist av allt. Remsan svarar på den utan att
 * ta plats: sju prickar och en rad tal.
 *
 * Markörerna följer appens språk (PassMarker): fylld prick = genomfört,
 * ihålig ring = planerat men inte gjort. Bakåt i tiden visas bara det som
 * faktiskt blev av — en ring på onsdag som var i förrgår säger inget man kan
 * göra något åt, den påminner bara om ett missat pass. Framåt är ringen
 * däremot hela poängen.
 */

export type WeekStripDay = {
  /** YYYY-MM-DD */
  date: string;
  /** Genomförda passkategorier, i ordning. */
  done: string[];
  /** Planerade passtyper. Visas bara när dagen saknar genomfört pass. */
  planned: string[];
  isToday: boolean;
  isPast: boolean;
};

/** Planerade pass som inte motsvaras av ett gjort pass samma dag — samma
 * parning som kortet för dagens pass (lib/pair-plan.ts), så att remsan och
 * kortet alltid säger samma sak. */
function remainingPlanned(planned: string[], done: string[]): string[] {
  return pairPlanDone(planned, done, (p) => p, (d) => d)
    .filter((r) => r.plan != null && r.done == null && r.plan !== "rest")
    .map((r) => r.plan as string);
}

export function WeekStrip({
  days,
  doneCount,
  plannedCount,
  kilometres,
  href,
  bare = false,
}: {
  /** Utan egen ram, när remsan ligger i ett annat kort (dagens pass på Idag). */
  bare?: boolean;
  days: WeekStripDay[];
  doneCount: number;
  plannedCount: number;
  kilometres: number;
  href: string;
}) {
  const summary =
    plannedCount > 0
      ? `${doneCount} av ${plannedCount} planerade pass`
      : `${doneCount} ${doneCount === 1 ? "pass" : "pass"}`;

  return (
    <Link
      href={href}
      className={
        bare
          ? "flex flex-col gap-2 p-4 transition-colors hover:bg-[var(--surface-raised)]"
          : "flex flex-col gap-2 rounded-[14px] border border-[var(--line)] bg-[var(--surface)] p-3 transition-colors hover:border-[var(--ink-3)] hover:bg-[var(--surface-raised)]"
      }
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
{bare ? (
          <span className="display text-xs font-semibold tracking-[0.08em] text-[var(--ink-3)] uppercase">Veckan</span>
        ) : (
          <span />
        )}
        <span className="flex items-center gap-1 text-xs text-[var(--ink-3)]">
          Öppna veckan
          <span
            aria-hidden
            className="inline-block h-1.5 w-1.5 -rotate-45 border-t border-r border-current"
          />
        </span>
      </div>

      <div className="flex gap-1">
        {days.map((day, i) => {
          /* Bakåt i tiden: bara det som blev av. Idag och framåt: det som
             blev av som prickar, och det som återstår av planen som ringar
             (2026-11-30). Förut ersatte första gjorda passet hela planen, så
             kvällens alternativträning försvann efter morgonlöpningen. */
          const left = day.isPast ? [] : remainingPlanned(day.planned, day.done);
          const markers = [
            ...day.done.map((type) => ({ type, planned: false })),
            ...left.map((type) => ({ type, planned: true })),
          ];

          return (
            <span
              key={day.date}
              className={`flex min-w-0 flex-1 flex-col items-center gap-1 rounded py-1 ${
                day.isToday ? "bg-[var(--surface-raised)]" : ""
              }`}
            >
              <span
                className={`text-[0.65rem] ${
                  day.isToday
                    ? "font-semibold text-[var(--foreground)]"
                    : "text-[var(--ink-3)]"
                }`}
              >
                {SV_WEEKDAYS_SHORT[i]}
              </span>
              {/* Fast höjd även när dagen är tom, så raden inte hoppar. */}
              <span className="flex h-3 items-center gap-0.5">
                {markers.slice(0, 3).map((m, mi) => (
                  <PassMarker key={`${day.date}-${mi}`} type={m.type} planned={m.planned} />
                ))}
              </span>
            </span>
          );
        })}
      </div>

      <p className="text-sm text-[var(--ink-2)]">
        {summary}
        {kilometres > 0 && (
          <>
            {" · "}
            <span className="tabular">{Math.round(kilometres)} km</span>
          </>
        )}
      </p>
    </Link>
  );
}
