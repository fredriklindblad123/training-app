import Link from "next/link";
import { PageHeader } from "@/components/ui/Page";
import { HowCalculated } from "@/components/ui/Explain";
import { formatDateShort, formatKm, formatPace } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import {
  canEditPlanning,
  getScopedProfile,
  viewableAthletes,
  type AthleteOption,
  type ScopedProfile,
} from "@/lib/auth-scope";
import { Stat, StatRow, StatCell } from "@/components/ui/Stat";
import {
  PHASE_LABELS,
  PHASE_TYPES,
  QUALITY_WORKOUT_TYPES,
  SLOT_LABELS,
  toDateKey,
  WEEKDAY_LABELS,
  WORKOUT_LABELS,
  WORKOUT_TYPES,
  workoutTypeColorVar,
  type PeriodType,
  type PhaseType,
  type WorkoutType,
} from "@/lib/planning";
import { RepGroupEditor, type RepGroupRow } from "@/components/RepGroupEditor";
import { ScrollToAnchor } from "@/components/ScrollToAnchor";
import { toggleCompetitionAthlete } from "@/app/(app)/tavlingar/actions";
import {
  addAthleteToPass,
  addPassOnDate,
  addPatternItem,
  addTemplateRepGroup,
  deletePlannedPass,
  removePatternItem,
  removeAdjustedForAthlete,
  setPatternItemAthlete,
  adoptIntoPattern,
  updatePatternItem,
  deleteTemplateRepGroup,
  removeAthleteFromPass,
  updateTemplateRepGroup,
} from "./actions";
import {
  buildPlanWeeks,
  outcomeKey,
  type CompetitionGroup,
  type CompetitionRow,
  type PlanWeek,
  type PassGroup,
  type PlannedPassRow,
} from "@/lib/plan-weeks";
import { matchPlanToSessions, type PlanOutcome, type PlannedWorkout } from "@/lib/plan-matching";
import {
  groupActivitiesIntoSessions,
  SESSION_ACTIVITY_COLUMNS,
  type SessionActivity,
} from "@/lib/sessions";
import { TRAINING_FACTORS } from "@/lib/training-factors";
import { fieldClass } from "@/components/ui/controls";

/* Blockplan: varje blocks eget dag-för-dag-veckomönster, en fas i taget —
 * speglar Excel-mallens Blockplan-flik. Flyttad hit ur /sasongen
 * 2026-08-17 (var tidigare nästlad under varje block), och förenklad samma
 * dag: ett block äger sitt mönster direkt (week_template_items.block_id)
 * — ingen separat namngiven "mall" att skapa, ingen delning mellan block.
 * Uttrycklig begäran: en gammal, coach-ägd mall läckte in mellan löpare
 * bara för att den delade fas med ett block, och det extra namngivnings-
 * steget kändes redundant ovanpå att blocket redan skapats på /sasongsoversikt —
 * "man får skapa ett nytt varje gång istället, lättare att begripa". */

const input =
  fieldClass;

type TemplateItemRow = {
  id: string;
  weekday: number;
  slot: number;
  workout_type: string;
  title: string | null;
  description: string | null;
  training_factor: string | null;
  target_duration_seconds?: number | null;
  /** null = alla löpare på blocket (2026-11-26). */
  athlete_ids?: string[] | null;
  template_rep_groups?: RepGroupRow[] | null;
};

type BlockRow = {
  id: string;
  name: string;
  period: PeriodType;
  phase: PhaseType;
  start_date: string;
  end_date: string;
  week_template_items?: TemplateItemRow[] | null;
  season_block_athletes?: { athlete_id: string }[] | null;
};

/** Ett block med sin veckovy. Delad mellan
 * Alla-vyn och den enskilda löparens vy så de aldrig kan glida isär —
 * samma resonemang som BlockCard på /sasongsoversikt. */
function BlockWeekSection({
  block,
  weeks,
  canEdit,
  blockAthletes,
  athletesById,
  athleteFilter,
  passes = [],
}: {
  /** Blockets alla planerade pass (alla löpare), till veckomönstret. */
  passes?: PlannedPassRow[];
  block: BlockRow;
  weeks: PlanWeek[];
  canEdit: boolean;
  blockAthletes: AthleteOption[];
  athletesById: Map<string, AthleteOption>;
  athleteFilter: string;
}) {
  const items = block.week_template_items ?? [];
  // Pågående block: veckor som slutat före innevarande vecka döljs bakom en
  // utfällbar rad. Andra block visas i sin helhet.
  const monday = currentMondayKey();
  const ongoing = block.start_date <= todayKey() && block.end_date >= todayKey();
  const pastWeeks = ongoing ? weeks.filter((w) => w.weekStart < monday) : [];
  const currentWeeks = ongoing ? weeks.filter((w) => w.weekStart >= monday) : weeks;
  return (
    <details
      className="group rounded-[14px] border border-[var(--line)] bg-[var(--surface)] p-3.5"
      /* Bara blocket som pågår är utfällt (ny UX 2026-11-21) — sidan var
         23 000 px hög på mobil när alla block stod öppna, och började med
         vårens tomma block. */
      open={block.start_date <= todayKey() && block.end_date >= todayKey()}
    >
      <summary className="flex cursor-pointer list-none flex-col gap-0.5 [&::-webkit-details-marker]:hidden">
        <span className="flex items-center justify-between gap-2">
          <span className="display text-lg font-semibold text-[var(--foreground)]">{block.name}</span>
          <span aria-hidden className="text-[var(--ink-3)] transition-transform group-open:rotate-90">›</span>
        </span>
        <span className="text-sm text-[var(--ink-3)]">
          {PHASE_LABELS[block.phase]} · {formatDateShort(block.start_date)}–{formatDateShort(block.end_date)}{" "}
          {block.end_date.slice(0, 4)} · {items.length} pass/vecka
        </span>
        {blockAthletes.length > 0 && (
          <span className="ml-2 text-sm text-[var(--ink-3)]">
            · {blockAthletes.map((a) => a.fullName ?? "namnlös").join(", ")}
          </span>
        )}
      </summary>

      {canEdit && (
        <WeekPattern
          block={block}
          items={items}
          athletes={(block.season_block_athletes ?? [])
            .map((r) => athletesById.get(r.athlete_id))
            .filter((a): a is AthleteOption => a != null)}
          passes={passes}
        />
      )}

      {/* Blocket börjar på innevarande vecka (2026-11-21, begärt). Veckorna
          som redan passerat ligger hopfällda överst och går att fälla ut. */}
      {pastWeeks.length > 0 && (
        <details className="group mt-3">
          <summary className="flex min-h-10 cursor-pointer list-none items-center gap-1.5 text-sm text-[var(--ink-2)] [&::-webkit-details-marker]:hidden">
            <span aria-hidden className="text-[var(--ink-3)] transition-transform group-open:rotate-90">›</span>
            Visa {pastWeeks.length} tidigare {pastWeeks.length === 1 ? "vecka" : "veckor"}
          </summary>
          <WeekGrid
            weeks={pastWeeks}
            blockId={block.id}
            canEdit={canEdit}
            blockAthletes={blockAthletes}
            athletesById={athletesById}
            athleteFilter={athleteFilter}
          />
        </details>
      )}
      <WeekGrid
        weeks={currentWeeks}
        blockId={block.id}
        canEdit={canEdit}
        blockAthletes={blockAthletes}
        athletesById={athletesById}
        athleteFilter={athleteFilter}
      />
    </details>
  );
}

/* Blockets veckomönster (2026-11-21): de sju dagarna med standardpassen,
 * och vägen att lägga till eller ta bort ett pass i VARJE vecka. Förut gick
 * mönstret bara att sätta när blocket skapades; ett styrkepass per vecka
 * fick läggas in dag för dag. */
const WEEKDAY_NAMES = ["Måndag", "Tisdag", "Onsdag", "Torsdag", "Fredag", "Lördag", "Söndag"];

function WeekPattern({
  block,
  items,
  athletes,
  passes,
}: {
  block: BlockRow;
  items: TemplateItemRow[];
  /** Alla löpare på blocket, oavsett vilken löpare vyn är filtrerad på. */
  athletes: AthleteOption[];
  /** Blockets planerade pass, alla löpare — för att räkna handjusterade. */
  passes: PlannedPassRow[];
}) {
  const today = todayKey();
  const from = today > block.start_date ? today : block.start_date;
  const ended = block.end_date < today;
  const weekdayOfKey = (k: string) => ((new Date(`${k}T12:00:00Z`).getUTCDay() + 6) % 7) + 1;
  const input = "h-11 rounded-[10px] border border-[var(--line)] bg-[var(--surface)] px-3 text-base text-[var(--foreground)]";
  return (
    <div className="mt-3 flex flex-col gap-2.5 rounded-[12px] bg-[var(--surface-raised)] p-3">
      <span className="display text-xs font-semibold tracking-[0.08em] text-[var(--ink-3)] uppercase">Veckomönster</span>
      <div className="flex flex-col">
        {WEEKDAY_NAMES.map((name, i) => {
          const day = items.filter((it) => it.weekday === i + 1).sort((a, b) => a.slot - b.slot);
          return (
            <div key={name} className="grid grid-cols-[40px_minmax(0,1fr)] items-start gap-2 border-t border-[var(--line)] py-1.5 first:border-t-0">
              <span className="pt-1 text-sm text-[var(--ink-3)]">{name.slice(0, 3)}</span>
              <span className="flex flex-col gap-1">
                {day.length === 0 && !passes.some((r) => r.scheduled_date >= today && weekdayOfKey(r.scheduled_date) === i + 1) ? (
                  <span className="pt-1 text-sm text-[var(--ink-3)]">vila</span>
                ) : (
                  day.map((it) => {
                    const ids = it.athlete_ids ?? athletes.map((a) => a.id);
                    const subset = it.athlete_ids != null;
                    const future = passes.filter(
                      (r) => r.slot === it.slot && r.scheduled_date >= today && weekdayOfKey(r.scheduled_date) === it.weekday,
                    );
                    const label = it.title || WORKOUT_LABELS[it.workout_type as WorkoutType] || it.workout_type;
                    return (
                      <span key={it.id} className="flex items-start justify-between gap-1">
                        {/* Passet fälls ut (2026-11-26): vilka löpare det gäller och
                            vad det är. Raden visar bara avvikelsen — "bara Alice,
                            Emma" — inte alla namn varje gång. */}
                        <details className="group/it min-w-0 flex-1">
                          <summary className="flex min-h-9 cursor-pointer list-none flex-col justify-center text-sm [&::-webkit-details-marker]:hidden">
                            <span className="flex min-w-0 items-center gap-2 text-[var(--foreground)]">
                              <span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: workoutTypeColorVar(it.workout_type) ?? "var(--ink-3)" }} />
                              <span className="truncate">{label}</span>
                              <span aria-hidden className="text-[var(--ink-3)] transition-transform group-open/it:rotate-90">›</span>
                            </span>
                            {subset && (
                              <span className="pl-4 text-xs text-[var(--ink-3)]">
                                {ids.length === 0
                                  ? "ingen löpare"
                                  : `bara ${athletes.filter((a) => ids.includes(a.id)).map((a) => a.fullName ?? "namnlös").join(", ")}`}
                              </span>
                            )}
                          </summary>
                          {!ended && (
                            <div className="mt-1 mb-2 flex flex-col gap-3 rounded-[10px] bg-[var(--surface)] p-3">
                              {athletes.length > 0 && (
                                <div className="flex flex-col gap-1.5">
                                  <span className="text-xs text-[var(--ink-3)]">
                                    Löpare · tryck för att ta med eller ta bort från {formatDateShort(from)}
                                  </span>
                                  <div className="flex flex-wrap gap-1.5">
                                    {athletes.map((a) => {
                                      const on = ids.includes(a.id);
                                      return (
                                        <form key={a.id} action={setPatternItemAthlete}>
                                          <input type="hidden" name="item_id" value={it.id} />
                                          <input type="hidden" name="athlete_id" value={a.id} />
                                          <input type="hidden" name="include" value={on ? "0" : "1"} />
                                          <button
                                            type="submit"
                                            aria-pressed={on}
                                            className={`flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-sm ${
                                              on
                                                ? "border-[var(--foreground)] bg-[var(--surface-raised)] font-semibold text-[var(--foreground)]"
                                                : "border-[var(--line)] text-[var(--ink-3)] line-through"
                                            }`}
                                          >
                                            {a.fullName ?? "namnlös"}
                                          </button>
                                        </form>
                                      );
                                    })}
                                  </div>
                                  {athletes
                                    .filter((a) => !ids.includes(a.id))
                                    .map((a) => {
                                      const left = future.filter((r) => r.user_id === a.id && r.status === "modified").length;
                                      return left > 0 ? (
                                        <form key={a.id} action={removeAdjustedForAthlete} className="flex flex-wrap items-center gap-2 text-xs text-[var(--ink-2)]">
                                          <input type="hidden" name="item_id" value={it.id} />
                                          <input type="hidden" name="athlete_id" value={a.id} />
                                          <span>
                                            {a.fullName} har {left} handjusterade {left === 1 ? "pass" : "pass"} kvar på{" "}
                                            {WEEKDAY_NAMES[it.weekday - 1].toLowerCase()}arna.
                                          </span>
                                          <button type="submit" className="underline underline-offset-2">
                                            Ta bort dem också
                                          </button>
                                        </form>
                                      ) : null;
                                    })}
                                </div>
                              )}
                              <form action={updatePatternItem} className="flex flex-col gap-2.5 border-t border-[var(--line)] pt-3">
                                <input type="hidden" name="item_id" value={it.id} />
                                <span className="text-xs text-[var(--ink-3)]">Ändra passet från {formatDateShort(from)}</span>
                                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[minmax(0,1fr)_6rem]">
                                  <label className="flex flex-col gap-1 text-sm">
                                    Passtyp
                                    <select name="workout_type" defaultValue={it.workout_type} className={input}>
                                      {WORKOUT_TYPES.filter((t) => t !== "rest").map((t) => (
                                        <option key={t} value={t}>
                                          {WORKOUT_LABELS[t]}
                                        </option>
                                      ))}
                                    </select>
                                  </label>
                                  <label className="flex flex-col gap-1 text-sm">
                                    Tid (min)
                                    <input
                                      name="target_duration_minutes"
                                      type="number"
                                      min={0}
                                      inputMode="numeric"
                                      defaultValue={it.target_duration_seconds ? Math.round(it.target_duration_seconds / 60) : undefined}
                                      className={input}
                                    />
                                  </label>
                                </div>
                                <label className="flex flex-col gap-1 text-sm">
                                  Rubrik
                                  <input name="title" defaultValue={it.title ?? ""} className={input} />
                                </label>
                                <label className="flex flex-col gap-1 text-sm">
                                  Beskrivning
                                  <textarea
                                    name="description"
                                    rows={2}
                                    defaultValue={it.description ?? ""}
                                    className="rounded-[10px] border border-[var(--line)] bg-[var(--surface)] px-3 py-2 text-base text-[var(--foreground)]"
                                  />
                                </label>
                                {(() => {
                                  const adjusted = future.filter((r) => r.status === "modified" && ids.includes(r.user_id));
                                  const who = [...new Set(adjusted.map((r) => r.user_id))]
                                    .map((id) => athletes.find((a) => a.id === id)?.fullName ?? "namnlös")
                                    .join(", ");
                                  return adjusted.length > 0 ? (
                                    <label className="flex items-start gap-2 text-sm text-[var(--ink-2)]">
                                      <input type="checkbox" name="include_adjusted" value="1" className="mt-1 h-4 w-4" />
                                      <span>
                                        Ändra även {adjusted.length} handjusterade pass ({who}). Annars ändras bara pass
                                        som följer mönstret.
                                      </span>
                                    </label>
                                  ) : null;
                                })()}
                                <button type="submit" className="flex min-h-11 items-center justify-center rounded-[10px] bg-[var(--foreground)] px-4 font-semibold text-[var(--background)]">
                                  Spara ändringen
                                </button>
                              </form>
                            </div>
                          )}
                        </details>
                        {!ended && (
                          <form action={removePatternItem}>
                            <input type="hidden" name="item_id" value={it.id} />
                            <input type="hidden" name="from_date" value={from} />
                            <button
                              type="submit"
                              aria-label={`Ta bort ${label} från ${WEEKDAY_NAMES[it.weekday - 1].toLowerCase()}arna från ${formatDateShort(from)}`}
                              title="Ta bort från mönstret och från kommande veckor"
                              className="flex h-9 w-9 items-center justify-center rounded-[8px] text-[var(--ink-3)] hover:bg-[var(--surface)] hover:text-[var(--foreground)]"
                            >
                              ×
                            </button>
                          </form>
                        )}
                      </span>
                    );
                  })
                )}
                {/* Utanför mönstret (2026-11-27, begärt): återkommande pass
                    som lagts in direkt i löparnas kalendrar — Alices
                    alternativträning, Nikes häck. Förut syntes de inte här
                    alls, och mönstret såg ut att vara hela veckan. */}
                {(() => {
                  const extras = new Map<string, { slot: number; type: string; title: string | null; minutes: number | null; users: Set<string>; dates: Set<string> }>();
                  for (const r of passes) {
                    if (r.scheduled_date < today || weekdayOfKey(r.scheduled_date) !== i + 1) continue;
                    if (day.some((it) => it.slot === r.slot && it.workout_type === r.workout_type)) continue;
                    const k = `${r.slot}|${r.workout_type}`;
                    const g = extras.get(k) ?? { slot: r.slot, type: r.workout_type, title: r.title, minutes: r.target_duration_seconds ? Math.round(r.target_duration_seconds / 60) : null, users: new Set<string>(), dates: new Set<string>() };
                    g.users.add(r.user_id);
                    g.dates.add(r.scheduled_date);
                    extras.set(k, g);
                  }
                  return [...extras.values()].map((g) => {
                    const names = athletes.filter((a) => g.users.has(a.id)).map((a) => a.fullName ?? "namnlös").join(", ");
                    // "I stället för" bara när mönsterpasset på platsen gäller
                    // samma löpare — annars är det ett eget pass för andra.
                    const replaces = day.find(
                      (it) => it.slot === g.slot && (it.athlete_ids == null || it.athlete_ids.some((a) => g.users.has(a))),
                    );
                    return (
                      <span key={`${g.slot}|${g.type}`} className="flex flex-col gap-1 py-0.5 text-sm">
                        <span className="flex min-w-0 items-center gap-2 text-[var(--ink-2)]">
                          <span aria-hidden className="h-2 w-2 shrink-0 rounded-full border" style={{ borderColor: workoutTypeColorVar(g.type) ?? "var(--ink-3)" }} />
                          <span className="truncate">{g.title || WORKOUT_LABELS[g.type as WorkoutType] || g.type}</span>
                        </span>
                        <span className="pl-4 text-xs text-[var(--ink-3)]">
                          {replaces
                            ? `bara ${names}, i stället för ${(replaces.title || WORKOUT_LABELS[replaces.workout_type as WorkoutType] || "mönstrets pass").toLowerCase()} · inlagt utanför mönstret`
                            : `bara ${names} · ${g.dates.size} kommande ${g.dates.size === 1 ? "vecka" : "veckor"} · inlagt utanför mönstret`}
                        </span>
                        {!replaces && !ended && (
                          <form action={adoptIntoPattern} className="pl-4">
                            <input type="hidden" name="block_id" value={block.id} />
                            <input type="hidden" name="weekday" value={i + 1} />
                            <input type="hidden" name="slot" value={g.slot} />
                            <input type="hidden" name="workout_type" value={g.type} />
                            <input type="hidden" name="title" value={g.title ?? ""} />
                            {g.minutes != null && <input type="hidden" name="target_duration_minutes" value={g.minutes} />}
                            {[...g.users].map((u) => (
                              <input key={u} type="hidden" name="athlete_ids" value={u} />
                            ))}
                            <button type="submit" className="text-xs text-[var(--ink-2)] underline underline-offset-2 hover:text-[var(--foreground)]">
                              Lägg in i mönstret
                            </button>
                          </form>
                        )}
                      </span>
                    );
                  });
                })()}
              </span>
            </div>
          );
        })}
      </div>
      {!ended && (
        <details className="group rounded-[10px] bg-[var(--surface)]">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between px-3 text-sm font-semibold text-[var(--foreground)] [&::-webkit-details-marker]:hidden">
            + Lägg till ett pass i varje vecka
            <span aria-hidden className="text-[var(--ink-3)] transition-transform group-open:rotate-90">›</span>
          </summary>
          <form action={addPatternItem} className="flex flex-col gap-3 border-t border-[var(--line)] p-3">
            <input type="hidden" name="block_id" value={block.id} />
            <div className="grid grid-cols-2 gap-2.5">
              <label className="flex flex-col gap-1 text-sm">
                Dag
                <select name="weekday" defaultValue="4" className={input}>
                  {WEEKDAY_NAMES.map((n, i) => (
                    <option key={n} value={i + 1}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-sm">
                Passtyp
                <select name="workout_type" defaultValue="strength" className={input}>
                  {WORKOUT_TYPES.filter((t) => t !== "rest").map((t) => (
                    <option key={t} value={t}>
                      {WORKOUT_LABELS[t]}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className="flex flex-col gap-1 text-sm">
              Rubrik
              <input name="title" placeholder="t.ex. Styrka – bål och höft" className={input} />
            </label>
            {athletes.length > 1 && (
              <fieldset className="flex flex-col gap-1.5 text-sm">
                <legend className="mb-1">Löpare</legend>
                <input type="hidden" name="athletes_chosen" value="1" />
                <div className="flex flex-wrap gap-x-4 gap-y-2">
                  {athletes.map((a) => (
                    <label key={a.id} className="flex min-h-9 items-center gap-2">
                      <input type="checkbox" name="athlete_ids" value={a.id} defaultChecked className="h-4 w-4" />
                      {a.fullName ?? "namnlös"}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            <label className="flex flex-col gap-1 text-sm">
              Beskrivning
              <textarea name="description" rows={2} placeholder="Vad passet innehåller" className="rounded-[10px] border border-[var(--line)] bg-[var(--surface)] px-3 py-2 text-base text-[var(--foreground)]" />
            </label>
            <div className="grid grid-cols-2 gap-2.5">
              <label className="flex flex-col gap-1 text-sm">
                Tid (min)
                <input name="target_duration_minutes" type="number" min={0} inputMode="numeric" className={input} />
              </label>
              <label className="flex flex-col gap-1 text-sm">
                Från och med
                <input name="from_date" type="date" defaultValue={from} min={block.start_date} max={block.end_date} className={input} />
              </label>
            </div>
            <button type="submit" className="flex min-h-11 items-center justify-center rounded-[10px] bg-[var(--foreground)] px-4 font-semibold text-[var(--background)]">
              Lägg till i veckomönstret
            </button>
            <p className="text-xs text-[var(--ink-3)]">
              Passet läggs in den veckodagen i alla veckor från datumet till blockets slut, för de valda löparna.
              Pass som redan ligger på samma dag och plats skrivs inte över. × tar bort ett pass ur mönstret och ur
              kommande veckor; pass som ändrats för hand eller redan gjorts blir kvar.
            </p>
          </form>
        </details>
      )}
    </div>
  );
}

/** Ett pass i veckovyn: sammanfattning + löparchips + "öppna" för
 * detaljer. Chips visas bara när blocket har fler än en taggad löpare —
 * med en enda löpare är "vilka är taggade" ingen fråga.
 */
function WeekPassCard({
  pass,
  blockId,
  canEdit,
  blockAthletes,
  athleteFilter,
}: {
  pass: PassGroup;
  blockId: string;
  canEdit: boolean;
  blockAthletes: AthleteOption[];
  /** Samma urval som vyn står på — följer med till passvyn så den visar
   * exakt de löpare man klickade i. */
  athleteFilter: string;
}) {
  /* Förenklat 2026-11-27 (begärt: "svårt att läsa"). Förut stod passtypen
   * tre gånger (rubrik, titel, kategori), varje namn bar ett ×, och "olika
   * per löpare" sa inte vem. Nu: rubriken en gång, en grå rad med typ, tid
   * och plats, namnen, och allt som ändrar passet bakom "Ändra". */
  const tagged = new Set(pass.athleteIds);
  const untagged = blockAthletes.filter((a) => !tagged.has(a.id));
  const showChips = blockAthletes.length > 1;
  // Samma färgkälla som resten av appen (workoutTypeColorVar). Vila och
  // test saknar färg med flit och ritas streckade.
  const typeColor = workoutTypeColorVar(pass.workoutType);
  const typeLabel = WORKOUT_LABELS[pass.workoutType as keyof typeof WORKOUT_LABELS] ?? pass.workoutType;

  /* Innehållet per löpare (2026-11-27). Kortet visar det vanligaste
   * innehållet; löpare med ett eget innehåll — Alices handjusterade pass med
   * distans, tid och fart — får en egen rad med just sitt. Förut visades
   * bara första radens tid, och Alices mål syntes inte alls. */
  type Row = PassGroup["rows"][number];
  const sig = (r: Row) =>
    `${r.title ?? ""}|${r.target_distance_meters ?? ""}|${r.target_duration_seconds ?? ""}|${r.target_pace_seconds_per_km ?? ""}|${r.training_factor ?? ""}`;
  const counts = new Map<string, number>();
  for (const r of pass.rows) counts.set(sig(r), (counts.get(sig(r)) ?? 0) + 1);
  const common = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  const base = pass.rows.find((r) => sig(r) === common) ?? pass.rows[0];
  const heading = base.title || typeLabel;
  const flat = (x: string) => x.toLowerCase().replace(/\s+/g, "");
  const targets = (r: Row, title: string) => {
    const min = r.target_duration_seconds != null ? Math.round(r.target_duration_seconds / 60) : null;
    return [
      r.target_distance_meters ? formatKm(r.target_distance_meters) : null,
      min != null && !flat(title).includes(`${min}min`) ? `${min} min` : null,
      r.target_pace_seconds_per_km ? formatPace(r.target_pace_seconds_per_km) : null,
    ].filter(Boolean) as string[];
  };
  // Bara det rubriken inte redan säger: typ och träningsfaktor ("Distans")
  // upprepade ofta rubriken ("Distans + styrka (bål)").
  const said = (label: string) => flat(heading).startsWith(flat(label));
  const factor = base.training_factor
    ? (TRAINING_FACTORS.find((f) => f.key === base.training_factor)?.label ?? base.training_factor)
    : null;
  const meta = [
    !said(typeLabel) ? typeLabel : null,
    ...targets(base, heading),
    pass.slot > 1 ? SLOT_LABELS[pass.slot] : null,
    factor && !said(factor) && factor !== typeLabel ? factor : null,
  ].filter(Boolean);
  const own = pass.rows
    .filter((r) => sig(r) !== common)
    .map((r) => {
      const name = blockAthletes.find((a) => a.id === r.user_id)?.fullName ?? "en löpare";
      const title = r.title && r.title !== base.title ? r.title : null;
      return { id: r.user_id, name, parts: [title, ...targets(r, r.title ?? "")].filter(Boolean) as string[] };
    });

  return (
    <div
      lang="sv"
      className="rounded border-l-4 bg-[var(--surface-raised)] px-2 py-1.5 text-xs break-words hyphens-auto"
      style={
        typeColor
          ? { borderLeftColor: typeColor }
          : { borderLeftStyle: "dashed", borderLeftColor: "currentColor" }
      }
    >
      {/* Passet öppnar alla dess löpare sida vid sida. */}
      <Link
        href={`/blockplan/pass?block=${blockId}&date=${pass.scheduledDate}&slot=${pass.slot}&athlete=${athleteFilter}`}
        className="block text-[0.8125rem] leading-snug font-semibold text-[var(--foreground)] underline-offset-2 hover:underline"
      >
        {heading}
      </Link>
      {meta.length > 0 && <div className="text-[0.6875rem] text-[var(--ink-3)]">{meta.join(" · ")}</div>}
      {own.map((o) => (
        <div key={o.id} className="mt-0.5 text-[0.6875rem] leading-snug text-[var(--ink-2)]">
          <span className="font-semibold text-[var(--foreground)]">{o.name}:</span>{" "}
          {o.parts.length > 0 ? o.parts.join(" · ") : "eget innehåll"}
        </div>
      ))}

      {showChips && (
        <div className="mt-1 flex flex-wrap gap-x-1.5 gap-y-0.5 text-[0.6875rem]">
          {blockAthletes
            .filter((a) => tagged.has(a.id))
            .map((a) => {
              const outcome = pass.outcomeByAthlete[a.id];
              const done = outcome === "genomfört" || outcome === "avvikande typ";
              return (
                <span
                  key={a.id}
                  title={`${a.fullName ?? "Löparen"}${outcome ? ` — ${outcome}` : ""}`}
                  className={done ? "font-medium text-[var(--foreground)]" : "text-[var(--ink-2)]"}
                >
                  {a.fullName ?? "namnlös"}
                  {/* Neutral bock (B4): genomfört är en uppgift, inget betyg. */}
                  {done && <span aria-label="genomfört"> ✓</span>}
                </span>
              );
            })}
        </div>
      )}

      {canEdit && (
        <details className="mt-1">
          <summary className="cursor-pointer list-none text-[0.6875rem] text-[var(--ink-3)] hover:text-[var(--foreground)] [&::-webkit-details-marker]:hidden">
            Ändra
          </summary>
          <div className="mt-1 flex flex-col gap-1.5 border-t border-[var(--line)] pt-1.5">
            {showChips &&
              blockAthletes
                .filter((a) => tagged.has(a.id))
                .map((a) => (
                  <form key={a.id} action={removeAthleteFromPass} className="flex items-center justify-between gap-1">
                    <input type="hidden" name="block_id" value={blockId} />
                    <input type="hidden" name="scheduled_date" value={pass.scheduledDate} />
                    <input type="hidden" name="slot" value={pass.slot} />
                    <input type="hidden" name="athlete_id" value={a.id} />
                    <span className="text-[var(--ink-2)]">{a.fullName ?? "namnlös"}</span>
                    <button
                      type="submit"
                      title={`Ta bort ${a.fullName ?? "löparen"} från passet`}
                      className="rounded px-1 text-[var(--ink-3)] hover:text-[var(--foreground)]"
                    >
                      ta bort
                    </button>
                  </form>
                ))}
            {showChips && untagged.length > 0 && (
              <form action={addAthleteToPass} className="flex items-center gap-1">
                <input type="hidden" name="block_id" value={blockId} />
                <input type="hidden" name="scheduled_date" value={pass.scheduledDate} />
                <input type="hidden" name="slot" value={pass.slot} />
                <input type="hidden" name="workout_type" value={pass.workoutType} />
                <select name="athlete_id" className={`${input} min-w-0 flex-1`} aria-label="Lägg till löpare">
                  {untagged.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.fullName ?? "namnlös löpare"}
                    </option>
                  ))}
                </select>
                <button type="submit" className="rounded bg-[var(--line)] px-1.5 py-0.5 hover:bg-[var(--ink-3)]">
                  + löpare
                </button>
              </form>
            )}
            <form action={deletePlannedPass}>
              <input type="hidden" name="block_id" value={blockId} />
              <input type="hidden" name="scheduled_date" value={pass.scheduledDate} />
              <input type="hidden" name="slot" value={pass.slot} />
              <input type="hidden" name="workout_type" value={pass.workoutType} />
              <button type="submit" className="text-[var(--ink-3)] underline-offset-2 hover:text-[var(--foreground)] hover:underline">
                Ta bort passet{pass.athleteIds.length > 1 ? " för alla" : ""}
              </button>
            </form>
          </div>
        </details>
      )}
    </div>
  );
}

/** "+ nytt pass" i en dagruta. Datumet ligger i rutan och sloten väljs
 * automatiskt av addPassOnDate (första lediga förmiddag/eftermiddag/kväll),
 * så det som återstår att fråga om är typ och vilka löpare — resten fylls i
 * efteråt via passets "öppna", precis som tränarens process ser ut:
 * skelett först, detaljer när det passar. Ersatte ett stort formulär mellan
 * blocken där datumet fick skrivas in för hand (uttrycklig begäran
 * 2026-08-21). */
function DayAddPass({
  blockId,
  date,
  blockAthletes,
}: {
  blockId: string;
  date: string;
  blockAthletes: AthleteOption[];
}) {
  return (
    <details className="shrink-0 text-xs">
      <summary className="cursor-pointer whitespace-nowrap text-[10px] text-[var(--ink-3)] hover:text-[var(--foreground)]">
        + nytt pass
      </summary>
      {/* Utfällt läge får egen bredd i stället för att pressas ihop av
          raden det ligger på — det är ett övergående läge, medan den
          hopfällda raden är den man ser hela tiden. */}
      <form action={addPassOnDate} className="mt-1 flex w-28 flex-col gap-1">
        <input type="hidden" name="block_id" value={blockId} />
        <input type="hidden" name="scheduled_date" value={date} />
        <select name="workout_type" defaultValue="easy" className={`${input} w-full`} aria-label="Typ">
          {WORKOUT_TYPES.map((w) => (
            <option key={w} value={w}>
              {WORKOUT_LABELS[w]}
            </option>
          ))}
          {/* Standardpasset laktattest (lib/lactate-test-pass.ts). */}
          <option value="laktattest">Laktattest (stegtest)</option>
        </select>
        {blockAthletes.length > 1 && (
          <select name="scope" defaultValue="alla" className={`${input} w-full`} aria-label="Gäller">
            <option value="alla">Alla på blocket</option>
            {blockAthletes.map((a) => (
              <option key={a.id} value={a.id}>
                Bara {a.fullName ?? "namnlös löpare"}
              </option>
            ))}
          </select>
        )}
        <button
          type="submit"
          className="rounded bg-[var(--line)] px-2 py-0.5 text-[11px] hover:bg-[var(--ink-3)]"
        >
          Lägg till
        </button>
      </form>
    </details>
  );
}

/** En planerad tävling i veckoraden. Visuellt skild från passen (ram +
 * accentfärg) — en tävling är inte ett pass tränaren ordinerar, den är en
 * fixpunkt han planerar runt. A-lopp markeras eftersom det är det som styr
 * periodiseringen. */
function CompetitionCard({
  competition,
  athletesById,
  blockAthletes,
  canEdit,
}: {
  competition: CompetitionGroup;
  athletesById: Map<string, AthleteOption>;
  /** Löparna på blocket — kandidaterna som kan kopplas på tävlingen. */
  blockAthletes: AthleteOption[];
  canEdit: boolean;
}) {
  const participants = competition.athleteIds
    .map((id) => athletesById.get(id))
    .filter((a): a is AthleteOption => a != null);
  const on = new Set(competition.athleteIds);

  return (
    <div className="rounded border border-amber-300 bg-amber-50 px-1.5 py-1 text-xs break-words dark:border-amber-700/60 dark:bg-amber-950/40">
      <div className="flex items-baseline gap-1">
        <span className="font-medium text-amber-900 dark:text-amber-200">{competition.name}</span>
        {competition.priority === "A" && (
          <span className="rounded bg-amber-200 px-1 text-[9px] font-medium text-amber-900 dark:bg-amber-800 dark:text-amber-100">
            A
          </span>
        )}
      </div>
      <div className="text-[10px] text-amber-800/80 dark:text-amber-300/80">tävling</div>
      {/* Löparchipsen är KLICKBARA (2026-09-17, begärt): att koppla på och av
          någon ska gå från den vy där man ser veckan, inte kräva ett hopp till
          Tävling och tillbaka. Samma handling som tävlingssidan använder, så
          de två kan aldrig göra olika saker.
          Utan redigeringsrätt blir de vanliga etiketter — en knapp som inte
          gör något är värre än ingen knapp. */}
      <div className="mt-0.5 flex flex-wrap gap-0.5">
        {canEdit
          ? blockAthletes.map((a) => (
              <form key={a.id} action={toggleCompetitionAthlete}>
                <input type="hidden" name="name" value={competition.name} />
                <input type="hidden" name="competition_date" value={competition.date} />
                <input type="hidden" name="athlete_id" value={a.id} />
                <button
                  type="submit"
                  title={
                    on.has(a.id)
                      ? `Ta bort ${a.fullName ?? "löpare"} från ${competition.name}`
                      : `Lägg till ${a.fullName ?? "löpare"} på ${competition.name}`
                  }
                  className={`rounded-full px-1.5 py-0.5 text-[10px] transition-colors ${
                    on.has(a.id)
                      ? "bg-amber-200 text-amber-900 dark:bg-amber-800 dark:text-amber-100"
                      : "border border-amber-300/60 text-amber-800/50 hover:text-amber-900 dark:border-amber-700/50 dark:text-amber-300/40 dark:hover:text-amber-200"
                  }`}
                >
                  {a.fullName ?? "namnlös"}
                </button>
              </form>
            ))
          : participants.map((a) => (
              <span
                key={a.id}
                className="rounded-full bg-amber-200 px-1.5 py-0.5 text-[10px] text-amber-900 dark:bg-amber-800 dark:text-amber-100"
              >
                {a.fullName ?? "namnlös"}
              </span>
            ))}
      </div>
    </div>
  );
}

/** Veckovyn: en rad per kalendervecka i blocket, tidigaste veckan överst,
 * dagarna som kolumner (uttrycklig begäran 2026-08-21). Ersätter den
 * abstrakta standardvecka-vyn i den enskilda löparens Blockplan —
 * standardveckan sätts numera vid blockskapandet på /sasongsoversikt, så det här
 * är platsen där tränaren arbetar med de pass som faktiskt ligger i
 * kalendern. */
/** Måndagen i innevarande vecka, i svensk tid.
 *
 * Räknas per rendering och inte en gång i modulen: en serverprocess lever
 * över dygnsskiften, och ett modulvärde hade frusit "nu" vid uppstart.
 * Svensk tid och inte serverns UTC, av samma skäl som i /detaljplan — strax
 * före midnatt är UTC fortfarande gårdagen och pekar då ut fel vecka. */
function todayKey(): string {
  return new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Stockholm" });
}

function currentMondayKey(): string {
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Stockholm" });
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

function WeekGrid({
  weeks,
  blockId,
  canEdit,
  blockAthletes,
  athletesById,
  athleteFilter,
}: {
  weeks: PlanWeek[];
  blockId: string;
  canEdit: boolean;
  blockAthletes: AthleteOption[];
  athletesById: Map<string, AthleteOption>;
  athleteFilter: string;
}) {
  if (weeks.length === 0) {
    return <p className="mt-3 text-xs text-[var(--ink-3)]">Inga veckor i blocket.</p>;
  }
  const currentMonday = currentMondayKey();
  return (
    <div className="mt-3 rounded-lg border border-[var(--line)] bg-[var(--surface)] sm:overflow-x-auto">
      {/* `table-fixed` + fast veckokolumn gör att alla sju dagkolumner blir
          exakt lika breda, och — eftersom varje block renderar samma tabell
          med samma mått — att måndagen i ett block hamnar rakt under
          måndagen i nästa. Utan det auto-anpassar varje tabell sig efter
          sitt EGET innehåll, så två block med olika många löpare eller
          längre passrubriker fick olika kolumnbredder och dagarna
          hamnade i sicksack mellan blocken (uttrycklig begäran 2026-08-21).

          På mobil får sju dagkolumner inte plats (960 px på en 390 px-skärm).
          Samma tabell ställs då om med CSS till en lista: varje vecka blir ett
          kort och dagarna staplas under varandra, med dagnamnet till vänster.
          En och samma DOM i stället för en separat mobilvy — redigeringen
          (passkort, "+ nytt pass") finns då bara på ett ställe. */}
      <table className="block w-full border-collapse text-xs sm:table sm:min-w-[960px] sm:table-fixed">
        <thead className="hidden sm:table-header-group">
          <tr>
            <th className="w-24 border-b border-[var(--line)] px-1 pb-1 text-left font-medium text-[var(--ink-3)]">
              Vecka
            </th>
            {WEEKDAY_LABELS.map((label) => (
              <th
                key={label}
                className="border-b border-[var(--line)] px-1 pb-1 text-left font-medium text-[var(--ink-3)]"
              >
                {label.slice(0, 3)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="block sm:table-row-group">
          {weeks.map((week) => (
            /* Innevarande vecka får ett ankare (ScrollToAnchor rullar hit vid
               laddning) och en tydligare ram. scroll-mt håller raden fri från
               det klistrade sidhuvudet, som annars lägger sig över den. */
            <tr
              key={week.weekStart}
              /* Varje rad bär sitt datum — ScrollToAnchor väljer den första
                 som är idag eller senare, och behöver därför inte veta något
                 om block eller om vilken vecka som är "rätt". */
              data-week={week.weekStart}
              className={`block scroll-mt-28 border-b border-[var(--line)] align-top sm:table-row sm:border-b-0 ${
                week.weekStart === currentMonday ? "bg-[var(--surface-raised)]/60" : ""
              }`}
            >
              <td className="block px-2 pt-2 pb-1 sm:table-cell sm:border-b sm:border-[var(--line)] sm:px-1 sm:py-2">
                <div className="font-medium text-[var(--ink-2)]">
                  v{week.isoWeekNumber}
                  {week.weekStart === currentMonday && (
                    <span className="ml-1 text-[10px] font-normal text-[var(--ink-3)]">nu</span>
                  )}
                </div>
                <div className="text-[10px] text-[var(--ink-3)]">{week.weekStart}</div>
              </td>
              {week.days.map((day, di) => {
                const canEditableDay = canEdit && !week.outside[di];
                // På mobil visas bara dagar som har något att visa eller där
                // ett pass kan läggas till — tomma dagar utanför blocket finns
                // bara för att hålla rutnätets form på stor skärm.
                const hasContent =
                  day.competitions.length > 0 || day.passes.length > 0 || canEditableDay;
                return (
                <td
                  key={day.date}
                  className={`${hasContent ? "flex" : "hidden"} gap-2 px-2 py-1.5 sm:table-cell sm:border-b sm:border-[var(--line)] sm:px-1 sm:py-2 ${
                    week.outside[di] ? "bg-[var(--surface-raised)]/40" : ""
                  }`}
                >
                  <span className="w-9 shrink-0 pt-0.5 font-medium text-[var(--ink-3)] sm:hidden">
                    {WEEKDAY_LABELS[di].slice(0, 3)}
                  </span>
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    {day.competitions.map((c) => (
                      <CompetitionCard
                        key={c.key}
                        competition={c}
                        athletesById={athletesById}
                        blockAthletes={blockAthletes}
                        canEdit={canEdit}
                      />
                    ))}
                    {day.passes.map((p) => (
                      <WeekPassCard
                        key={p.key}
                        pass={p}
                        blockId={blockId}
                        canEdit={canEdit}
                        blockAthletes={blockAthletes}
                        athleteFilter={athleteFilter}
                      />
                    ))}
                    {/* "+ nytt pass" hör till DAGEN, inte till något av
                        passen, och ligger därför utanför passkorten
                        (uttrycklig begäran 2026-08-21). Dagar utanför
                        blockets datumspann får den inte — de finns bara för
                        att veckoraden ska behålla sin form. */}
                    {canEditableDay && (
                      <DayAddPass blockId={blockId} date={day.date} blockAthletes={blockAthletes} />
                    )}
                  </div>
                </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** "Alla"-läget — och en coachs STARTVY på /blockplan (uttrycklig begäran
 * 2026-08-21: veckovyn ska synas direkt, utan att först gå in på en löpare).
 * Visar samma redigerbara veckovy som den enskilda löparvyn, men med alla
 * löpare som är taggade på varje block, så tränaren kan justera, lägga till
 * pass och tagga på/av löpare på ett ställe. Ett delat block visas EN gång,
 * inte en gång per löpare. */
async function BlockplanOverview({
  supabase,
  scoped,
  canEdit,
}: {
  supabase: Awaited<ReturnType<typeof createClient>>;
  scoped: ScopedProfile;
  canEdit: boolean;
}) {
  const athletes = viewableAthletes(scoped);
  const athleteIds = athletes.map((a) => a.id);
  const athletesById = new Map(athletes.map((a) => [a.id, a]));
  // Samma innevarande-år-avgränsning som ArsplanOverview — uttrycklig
  // begäran att de två sidornas "Alla"-vyer visar samma tidsperiod för alla
  // löpare, så de faktiskt går att jämföra sida vid sida.
  const currentYear = toDateKey(new Date()).slice(0, 4);

  const { data: blockAthleteRows } =
    athleteIds.length > 0
      ? await supabase
          .from("season_block_athletes")
          .select("block_id, athlete_id")
          .in("athlete_id", athleteIds)
      : { data: [] as { block_id: string; athlete_id: string }[] };

  const athleteIdsByBlockId = new Map<string, string[]>();
  for (const row of blockAthleteRows ?? []) {
    const list = athleteIdsByBlockId.get(row.block_id) ?? [];
    list.push(row.athlete_id);
    athleteIdsByBlockId.set(row.block_id, list);
  }
  const blockIds = [...athleteIdsByBlockId.keys()];

  const { data: blocks } =
    blockIds.length > 0
      ? await supabase
          .from("season_blocks")
          .select(
            "id, name, period, phase, start_date, end_date, week_template_items(id, weekday, slot, workout_type, title, description, training_factor, target_duration_seconds, athlete_ids), season_block_athletes(athlete_id)",
          )
          .in("id", blockIds)
          .order("start_date")
      : { data: [] as BlockRow[] };

  const blockList = ((blocks ?? []) as BlockRow[]).filter(
    (b) => b.start_date.slice(0, 4) <= currentYear && b.end_date.slice(0, 4) >= currentYear,
  );

  if (blockList.length === 0) {
    return <p className="text-sm text-[var(--ink-3)]">Inga block i år ännu.</p>;
  }

  const { passesByBlock, competitionsByBlock, outcomes } = await loadWeekData(supabase, blockList);

  return (
    <div className="flex flex-col gap-4">
      {blockList.map((b) => {
        const blockAthletes = (athleteIdsByBlockId.get(b.id) ?? [])
          .map((id) => athletesById.get(id))
          .filter((a): a is AthleteOption => a != null);
        return (
          <BlockWeekSection
            key={b.id}
            block={b}
            weeks={buildPlanWeeks(
              b.start_date,
              b.end_date,
              passesByBlock.get(b.id) ?? [],
              competitionsByBlock.get(b.id) ?? [],
              outcomes,
            )}
            canEdit={canEdit}
            blockAthletes={blockAthletes}
            athletesById={athletesById}
            athleteFilter="alla"
            passes={passesByBlock.get(b.id) ?? []}
          />
        );
      })}
    </div>
  );
}

/** Passen och tävlingarna som veckovyn behöver, för en uppsättning block.
 * Delad mellan Alla-vyn och den enskilda löparvyn så båda hämtar exakt
 * samma sak. Tävlingar hämtas per blockets datumspann utvidgat till hela
 * veckoraderna (±7 dagar räcker: veckoserien kan aldrig sträcka sig längre
 * utanför spannet än en ofullständig vecka i vardera änden). */
async function loadWeekData(
  supabase: Awaited<ReturnType<typeof createClient>>,
  blockList: BlockRow[],
): Promise<{
  passesByBlock: Map<string, PlannedPassRow[]>;
  competitionsByBlock: Map<string, CompetitionRow[]>;
  outcomes: Map<string, PlanOutcome>;
}> {
  const passesByBlock = new Map<string, PlannedPassRow[]>();
  const competitionsByBlock = new Map<string, CompetitionRow[]>();
  const outcomes = new Map<string, PlanOutcome>();
  if (blockList.length === 0) return { passesByBlock, competitionsByBlock, outcomes };

  const allAthleteIds = [
    ...new Set(blockList.flatMap((b) => (b.season_block_athletes ?? []).map((r) => r.athlete_id))),
  ];
  if (allAthleteIds.length === 0) return { passesByBlock, competitionsByBlock, outcomes };

  const blockIds = blockList.map((b) => b.id);
  const minDate = blockList.reduce((m, b) => (b.start_date < m ? b.start_date : m), blockList[0].start_date);
  const maxDate = blockList.reduce((m, b) => (b.end_date > m ? b.end_date : m), blockList[0].end_date);
  const pad = (dateKey: string, days: number) => {
    const d = new Date(`${dateKey}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  };

  const [{ data: plannedRows }, { data: competitionRows }, { data: activityRows }] =
    await Promise.all([
      supabase
        .from("planned_workouts")
        .select(
          "id, user_id, scheduled_date, slot, workout_type, title, description, target_distance_meters, target_duration_seconds, target_pace_seconds_per_km, training_factor, status, block_id",
        )
        .in("block_id", blockIds)
        .in("user_id", allAthleteIds),
      supabase
        .from("competitions")
        .select("id, user_id, competition_date, name, priority")
        .in("user_id", allAthleteIds)
        .gte("competition_date", pad(minDate, -7))
        .lte("competition_date", pad(maxDate, 7)),
      // Utfallet: `planned_workouts.status` skrivs aldrig (verifierat
      // 2026-08-22 — alla rader är `planned`, ingen har
      // linked_activity_id), så "genomfört" måste räknas fram ur de
      // faktiska aktiviteterna i läsvägen. Samma väg som /sasongsoversikt och
      // kalendern: activities → groupActivitiesIntoSessions →
      // matchPlanToSessions.
      supabase
        .from("activities")
        .select(SESSION_ACTIVITY_COLUMNS)
        .in("user_id", allAthleteIds)
        .gte("start_time", minDate)
        .lte("start_time", pad(maxDate, 1))
        .order("start_time"),
    ]);

  for (const row of (plannedRows ?? []) as (PlannedPassRow & { block_id: string })[]) {
    passesByBlock.set(row.block_id, [...(passesByBlock.get(row.block_id) ?? []), row]);
  }

  // En tävling hör inte till ett block i databasen — den hamnar i varje
  // block vars veckorader täcker datumet, och bara för löpare som faktiskt
  // är taggade på det blocket (annars skulle en av coachens löpare visas
  // som deltagare i ett block hon inte ens tränar).
  for (const b of blockList) {
    const athletes = new Set((b.season_block_athletes ?? []).map((r) => r.athlete_id));
    competitionsByBlock.set(
      b.id,
      ((competitionRows ?? []) as CompetitionRow[]).filter(
        (c) =>
          athletes.has(c.user_id) &&
          c.competition_date >= pad(b.start_date, -7) &&
          c.competition_date <= pad(b.end_date, 7),
      ),
    );
  }

  // Matchningen körs PER LÖPARE: matchPlanToSessions parar ihop planerade
  // pass med genomförda inom en dag, och att blanda två löpares dagar i
  // samma anrop skulle para Alices pass med Nikes aktivitet.
  const plannedByAthlete = new Map<string, (PlannedWorkout & { user_id: string })[]>();
  for (const row of (plannedRows ?? []) as (PlannedPassRow & { block_id: string })[]) {
    plannedByAthlete.set(row.user_id, [...(plannedByAthlete.get(row.user_id) ?? []), row]);
  }
  const activitiesByAthlete = new Map<string, SessionActivity[]>();
  for (const a of (activityRows ?? []) as unknown as (SessionActivity & { user_id: string })[]) {
    activitiesByAthlete.set(a.user_id, [...(activitiesByAthlete.get(a.user_id) ?? []), a]);
  }
  for (const [athleteId, planned] of plannedByAthlete) {
    const sessions = groupActivitiesIntoSessions(activitiesByAthlete.get(athleteId) ?? []);
    for (const m of matchPlanToSessions(planned, sessions)) {
      if (!m.planned) continue; // oplanerade pass hör inte till någon plan-ruta
      outcomes.set(
        outcomeKey(athleteId, m.planned.scheduled_date, m.planned.slot ?? 1),
        m.outcome,
      );
    }
  }

  return { passesByBlock, competitionsByBlock, outcomes };
}

/* Ingen searchParams. Sidan tar INGEN löparparameter sedan 2026-09-17:
 * planeringen är tränarens arbetsyta och visar alltid hela gruppen, och en
 * löpare ser alltid sig själv. Att ta emot parametern och ignorera den hade
 * varit ett löfte sidan inte håller. */
export default async function BlockplanPage() {
  const supabase = await createClient();

  const scoped = await getScopedProfile(supabase);
  if (!scoped) return null;

  /* En coach ser ALLTID hela gruppen här, oavsett `?athlete=` (2026-09-17).
   *
   * Planeringen är tränarens arbetsyta: han lägger upp block och veckor för
   * alla, även om inte varje pass gäller alla. Att smalna av till en person
   * gör vyn sämre på precis det den finns för — passen tappar sina löparchips
   * och man ser inte längre vem som ligger på vad.
   *
   * Parametern följde tidigare med från loggen via menyn, så ett klick på
   * "Block" efter att ha tittat på Alice landade i hennes vy utan att man
   * bett om det. Menyn bär den inte längre (se BottomNav), och den här raden
   * gör att inte heller en gammal länk eller ett bokmärke kan göra det.
   *
   * En LÖPARE faller fortfarande igenom till vyn nedanför — hon har bara sina
   * egna block, och för henne är "hela gruppen" hon själv. */
  if (scoped.role === "coach") {
    return (
      <div className="flex flex-1 flex-col gap-8 px-4 py-6 sm:px-6 sm:py-8">
        <ScrollToAnchor fromWeek={currentMondayKey()} />
        <PageHeader title="Block" lead="Blockens veckor dag för dag. Det block som pågår är utfällt." />
        <Link
          href="/blockplan/nytt"
          className="flex min-h-12 items-center justify-center rounded-xl bg-[var(--foreground)] px-4 font-semibold text-[var(--background)] hover:opacity-90"
        >
          Skapa nytt block →
        </Link>
        <HowCalculated summary="Så fungerar Block">
          <p>
            Öppna ett pass för att fylla på detaljer, eller tagga på och av löpare direkt i rutan. Tävlingar
            läggs in under Tävling — flera löpare kan taggas på samma tävling — och dyker upp här automatiskt.
          </p>
        </HowCalculated>
        <BlockplanOverview supabase={supabase} scoped={scoped} canEdit={canEditPlanning(scoped)} />
      </div>
    );
  }

  /* Hit når bara en LÖPARE — coachen returnerade ovanför. Hon ser alltid sig
   * själv, så varken löparläge eller `?athlete=` spelar någon roll här. */
  const scopedUserId = scoped.userId;
  const canEdit = canEditPlanning(scoped);

  /* En fråga i stället för två i rad. Blockets eget mönster hämtas nästlat —
   * inget separat mall-objekt att slå upp längre. template_rep_groups(*)
   * hämtas två led ner (K1); en saknad tabell (migrationen inte körd) ger bara
   * undefined, aldrig ett kastat fel.
   *
   * TVÅ inbäddningar av season_block_athletes, och det är avsiktligt:
   * `blockFilter` med !inner finns bara för att filtrera fram löparens block,
   * `season_block_athletes` utan filter är den fulla listan som löparchipsen
   * behöver. Ett naivt !inner hade tyst reducerat listan till den inloggade —
   * testat mot produktionsdatan: ett block med två löpare gav 1 med naiv
   * variant och 2 med alias. Det hade sett ut som att blocket bara gällde en
   * person. */
  const { data: blocks } = await supabase
    .from("season_blocks")
    .select(
      "id, name, period, phase, start_date, end_date, week_template_items(*, template_rep_groups(*)), season_block_athletes(athlete_id), blockFilter:season_block_athletes!inner(athlete_id)",
    )
    .eq("blockFilter.athlete_id", scopedUserId)
    .order("start_date");

  const blockList = (blocks ?? []) as BlockRow[];
  // Namn för löparchips och väljare — bara coacher har fler än sig själv,
  // se athletesById-uppslaget nedan.
  const athletesById = new Map(viewableAthletes(scoped).map((a) => [a.id, a]));

  // Veckovyn visar passen för ALLA löpare som är taggade på blocket, inte
  // bara den löpare vyn är scopad till — hela poängen är att se vilka
  // löpare som ligger på vilket pass.
  const { passesByBlock, competitionsByBlock, outcomes } = await loadWeekData(supabase, blockList);

  // Visa bara faser som faktiskt har ett block — en lista med alla sex
  // faser, mest tomma, gjorde det svårt att se vad man faktiskt skulle
  // göra. Arbetsflödet är Flerårsplan → Säsongsöversikt (skapar block) → Blockplan
  // (fyller i just den fasens block), så Blockplan speglar vad som redan
  // finns i Säsongsöversikt i stället för att lista hela taxonomin i förväg.
  const relevantPhases = PHASE_TYPES.filter((phase) => blockList.some((b) => b.phase === phase));


  return (
    <div className="flex flex-1 flex-col gap-8 px-4 py-6 sm:px-6 sm:py-8">
      <ScrollToAnchor fromWeek={currentMondayKey()} />
      <div>
        <h1 className="display text-[2rem] leading-[1.08] font-bold text-[var(--foreground)]">Blockplan</h1>
        <p className="mt-1 max-w-3xl text-sm text-[var(--ink-2)]">
          Varje blocks eget dag-för-dag-veckomönster. Ett pass som läggs till här syns i
          kalendern direkt.
        </p>
      </div>
      {/* Nytt block skapas i ett flöde i tre steg sedan 2026-11-21 —
          ram, veckomönster och veckornas typ på ett ställe. */}
      <Link
        href="/blockplan/nytt"
        className="flex min-h-12 items-center justify-center rounded-xl bg-[var(--foreground)] px-4 font-semibold text-[var(--background)] hover:opacity-90"
      >
        Skapa nytt block →
      </Link>

      {/* Planens omfattning i tre tal. Sidan öppnade tidigare direkt i en lista
          av block, så "hur mycket är planerat" gick bara att få genom att räkna
          veckorutorna själv. */}
      {blockList.length > 0 && (
        <StatRow columns={3}>
          <StatCell>
            <Stat label="Block" value={blockList.length} sub={`${relevantPhases.length} faser`} />
          </StatCell>
          <StatCell>
            <Stat
              label="Pass i mönstret"
              value={blockList.reduce((n, b) => n + (b.week_template_items ?? []).length, 0)}
              sub="per vecka, alla block"
            />
          </StatCell>
          <StatCell>
            <Stat
              size="sm"
              label="Planen sträcker sig till"
              value={blockList.map((b) => b.end_date).sort().at(-1) ?? "—"}
              sub={`från ${blockList.map((b) => b.start_date).sort()[0] ?? "—"}`}
            />
          </StatCell>
        </StatRow>
      )}

      {relevantPhases.length === 0 && (
        <p className="text-sm text-[var(--ink-3)]">
          Inga block skapade ännu. Lägg upp ett block för säsongens första fas på{" "}
          <Link href="/sasongsoversikt" className="underline">
            Säsongsöversikt
          </Link>{" "}
          — det dyker upp här automatiskt så fort det finns.
        </p>
      )}

      {/* Block i datumordning, tidigaste överst (uttrycklig begäran
          2026-08-21). Fas-grupperingen som låg här tidigare är borta: den
          lade ett lager mellan tränaren och veckorna utan att svara på
          någon fråga han faktiskt ställer i den här vyn — fasen står kvar
          på varje blockrubrik. */}
      <div className="flex flex-col gap-4">
        {blockList.map((b) => {
          const items = b.week_template_items ?? [];
          // K1: repgrupps-redigeraren visas bara för kvalitetstyper som
          // standard (fallgrop 1), men aldrig hårt blockerad — redan
          // inlagda grupper (t.ex. efter ett typbyte) visas oavsett.
          const repEditableItems = items.filter(
            (it) =>
              QUALITY_WORKOUT_TYPES.includes(it.workout_type as WorkoutType) ||
              (it.template_rep_groups ?? []).length > 0,
          );
          // Den här vyn är filtrerad på EN löpare, så bara hennes pass,
          // hennes chip och hennes tävlingar ska synas — inte hela blockets
          // (uttrycklig begäran 2026-08-22). Filtreringen görs på datan i
          // stället för i rutnätet: ett pass som bara andra löpare har
          // försvinner då helt ur hennes vecka, i stället för att ligga kvar
          // som ett tomt kort.
          const blockAthletes = (b.season_block_athletes ?? [])
            .map((r) => athletesById.get(r.athlete_id))
            .filter((a): a is AthleteOption => a != null)
            .filter((a) => a.id === scopedUserId);

          return (
            <div key={b.id} className="flex flex-col gap-2">
              <BlockWeekSection
                block={b}
                weeks={buildPlanWeeks(
                  b.start_date,
                  b.end_date,
                  (passesByBlock.get(b.id) ?? []).filter((r) => r.user_id === scopedUserId),
                  (competitionsByBlock.get(b.id) ?? []).filter((c) => c.user_id === scopedUserId),
                  outcomes,
                )}
                canEdit={canEdit}
                blockAthletes={blockAthletes}
                athletesById={athletesById}
                athleteFilter={scopedUserId}
                passes={passesByBlock.get(b.id) ?? []}
              />

              {canEdit && repEditableItems.length > 0 && (
                <details className="rounded-lg border border-[var(--line)] p-3">
                  <summary className="cursor-pointer text-xs font-medium text-[var(--ink-3)]">
                    Repgrupper i standardveckan — {repEditableItems.length} pass
                  </summary>
                  <p className="mt-2 text-xs text-[var(--ink-3)]">
                    Gäller blockets veckomönster, alltså framtida utrullningar. Ett pass som redan
                    ligger i kalendern ändras i veckovyn ovan.
                  </p>
                  <div className="mt-3 flex flex-col gap-3">
                    {repEditableItems.map((it) => (
                      <div key={it.id}>
                        <div className="mb-1 text-xs text-[var(--ink-3)]">
                          {WEEKDAY_LABELS[it.weekday - 1]} ·{" "}
                          {WORKOUT_LABELS[it.workout_type as keyof typeof WORKOUT_LABELS] ??
                            it.workout_type}
                          {it.title ? ` · ${it.title}` : ""}
                        </div>
                        <RepGroupEditor
                          groups={it.template_rep_groups ?? []}
                          parentIdField="template_item_id"
                          parentId={it.id}
                          addAction={addTemplateRepGroup}
                          updateAction={updateTemplateRepGroup}
                          deleteAction={deleteTemplateRepGroup}
                        />
                      </div>
                    ))}
                  </div>
                </details>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
