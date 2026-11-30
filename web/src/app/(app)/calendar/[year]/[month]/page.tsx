import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getScopedProfile, resolveScopedUserId } from "@/lib/auth-scope";
import {
  SV_MONTHS,
  SV_WEEKDAYS_SHORT,
  type DayStatus,
  dateKey,
  daysInMonth,
  firstWeekdayOfMonth,
  isValidYear,
  isValidMonth,
} from "@/lib/calendar-utils";
import { CalendarNav } from "@/components/CalendarHorizon";
import { AvailabilityBand } from "@/components/AvailabilityBand";
import type { AvailabilityPeriod } from "@/lib/planning";
import {
  SESSION_ACTIVITY_COLUMNS,
  groupActivitiesIntoSessions,
  type SessionActivity,
  type TrainingSession,
} from "@/lib/sessions";
import {
  matchPlanToSessions,
  summarizeCompliance,
  type PlannedWorkout,
} from "@/lib/plan-matching";
import { PeriodStatTiles } from "@/components/PeriodStatTiles";
import { PassMarker } from "@/components/PassMarker";
import { pairPlanDone } from "@/lib/pair-plan";
import { DiaryMarkers } from "@/components/DiaryMarkers";
import { typeLabel, unmatchedCompetitions, COMPETED_BADGE_COLOR } from "@/lib/day-outcome";
import { BlockBand, type BandBlock } from "@/components/BlockBand";
import { athleteBlocks, blockHrefFor } from "@/lib/calendar-block";
import { getViewMode } from "@/lib/view-mode";

export default async function MonthPage({
  params,
  searchParams,
}: {
  params: Promise<{ year: string; month: string }>;
  searchParams: Promise<{ athlete?: string }>;
}) {
  const { year: yearParam, month: monthParam } = await params;
  const year = Number(yearParam);
  const month = Number(monthParam);
  if (!isValidYear(year) || !isValidMonth(month)) {
    notFound();
  }

  const monthStart = dateKey(year, month, 1);
  const nextMonth = month === 12 ? { year: year + 1, month: 1 } : { year, month: month + 1 };
  const prevMonth = month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 };
  const monthEndExclusive = dateKey(nextMonth.year, nextMonth.month, 1);
  const now = new Date();
  const todayKey = dateKey(now.getFullYear(), now.getMonth() + 1, now.getDate());

  const supabase = await createClient();
  const scoped = await getScopedProfile(supabase);
  if (!scoped) return null;
  const { athlete: athleteParam } = await searchParams;
  const runnerMode = scoped.role === "coach" && (await getViewMode()) === "runner";
  const scopedUserId = resolveScopedUserId(scoped, athleteParam, runnerMode);
  const athleteQuery = scoped.role === "coach" ? `?athlete=${scopedUserId}` : "";

  const [
    { data: activities },
    { data: diaryEntries },
    { data: plannedWorkouts },
    { data: availabilityRows },
    { data: competitionRows },
    { data: blockRows },
    allBlocks,
  ] = await Promise.all([
    supabase
      .from("activities")
      .select(SESSION_ACTIVITY_COLUMNS)
      .eq("user_id", scopedUserId)
      .gte("start_time", monthStart)
      .lt("start_time", monthEndExclusive)
      .order("start_time"),
    supabase
      .from("diary_entries")
      .select("entry_date, day_type, session_log")
      .eq("user_id", scopedUserId)
      .gte("entry_date", monthStart)
      .lt("entry_date", monthEndExclusive)
      .not("day_type", "is", null),
    supabase
      .from("planned_workouts")
      .select("id, scheduled_date, workout_type, slot, title, target_distance_meters, target_duration_seconds")
      .eq("user_id", scopedUserId)
      .order("slot")
      .gte("scheduled_date", monthStart)
      .lt("scheduled_date", monthEndExclusive),
    // K7: perioder som överlappar månaden. Visas som ett band ovanför
    // rutnätet i stället för som etiketter i varje täckt dagcell —
    // månadscellerna bär redan planerat pass, utfall och statusbadge, och en
    // fjärde markering per dag hade gjort rutnätet oläsbart för den
    // information man faktiskt kommer dit för.
    supabase
      .from("availability_periods")
      .select("start_date, end_date, kind, label")
      .eq("user_id", scopedUserId)
      .lt("start_date", monthEndExclusive)
      .gte("end_date", monthStart),
    // Samma källa som veckovyn för tävlingsdagar — se lib/day-outcome.ts.
    // Garmins "race"-kategori missar tävlingar utan matchande mönster.
    supabase
      .from("competitions")
      .select("id, name, competition_date, priority")
      .eq("user_id", scopedUserId)
      .gte("competition_date", monthStart)
      .lt("competition_date", monthEndExclusive),
    /* Blocken som överlappar perioden. Hämtas med !inner-filtret på
       season_block_athletes, samma enda-fråga-mönster som planeringssidorna
       använder — se BlockBand för varför kalendern behöver det alls. */
    supabase
      .from("season_blocks")
      .select("id, name, period, phase, start_date, end_date, season_block_athletes!inner(athlete_id)")
      .eq("season_block_athletes.athlete_id", scopedUserId)
      .lte("start_date", monthEndExclusive)
      .gte("end_date", monthStart)
      .order("start_date"),
    // Hela blocklistan, till Block-fliken. blockRows ovan är bara de block
    // som överlappar månaden och duger inte: fliken ska peka på det block
    // som pågår NU, oavsett vilken månad man råkar titta på.
    athleteBlocks(supabase, scopedUserId),
  ]);

  // SESSION_ACTIVITY_COLUMNS är en runtime-sträng, så Supabase-klienten kan
  // inte härleda radtypen — se samma omväg i lib/sessions.ts-användarna på
  // /dashboard och /trends.
  const activityRows = (activities ?? []) as unknown as SessionActivity[];
  const monthSessions = groupActivitiesIntoSessions(activityRows);

  // Samma nyckeltalsrad som kalenderns övriga vyer (components/PeriodStatTiles.tsx).
  const monthPlanMatches = matchPlanToSessions(
    (plannedWorkouts ?? []) as unknown as PlannedWorkout[],
    monthSessions,
  );
  const monthCompliance = summarizeCompliance(monthPlanMatches);

  const sessionsByDay = new Map<string, TrainingSession[]>();
  for (const s of monthSessions) {
    sessionsByDay.set(s.date, [...(sessionsByDay.get(s.date) ?? []), s]);
  }

  const plannedByDay = new Map<string, PlannedWorkout[]>();
  for (const pw of (plannedWorkouts ?? []) as unknown as PlannedWorkout[]) {
    plannedByDay.set(pw.scheduled_date, [...(plannedByDay.get(pw.scheduled_date) ?? []), pw]);
  }

  const diaryLogByDay = new Map<string, string | null>();
  for (const entry of diaryEntries ?? []) {
    diaryLogByDay.set(entry.entry_date, (entry.session_log as string | null) ?? null);
  }

  const diaryByDay = new Map<string, DayStatus>();
  for (const entry of diaryEntries ?? []) {
    // "Ledig" visas inte som egen status — se lib/day-status.ts.
    if (entry.day_type && entry.day_type !== "rest") {
      diaryByDay.set(entry.entry_date, entry.day_type as DayStatus);
    }
  }

  const competitionsByDay = new Map<string, { name: string; priority: string }[]>();
  for (const c of competitionRows ?? []) {
    competitionsByDay.set(c.competition_date, [
      ...(competitionsByDay.get(c.competition_date) ?? []),
      { name: c.name, priority: c.priority },
    ]);
  }

  const numDays = daysInMonth(year, month);
  const offset = firstWeekdayOfMonth(year, month);
  const cells: Array<number | null> = [
    ...Array.from({ length: offset }, () => null),
    ...Array.from({ length: numDays }, (_, i) => i + 1),
  ];
  while (cells.length % 7 !== 0) cells.push(null);

  /* Horisontväxlarna pekar alltid på INNEVARANDE period (uttrycklig begäran
     2026-09-14). Tidigare följde de den period man råkade titta på: från mars
     2027 landade "Dag" på 1 mars 2027 och "Vecka" på veckan däromkring — ett
     datum man varken valt eller hade någon anledning att stå på.
     Växlaren byter tidshorisont, inte tidpunkt; vill man bläddra bakåt finns
     pilarna och "hoppa till datum". */

  // Innevarande dag/vecka/månad/år — se kommentaren vid horisontväxlaren.
  const nowForHorizon = new Date();
  const hY = nowForHorizon.getFullYear();
  const hM = nowForHorizon.getMonth() + 1;
  const hD = nowForHorizon.getDate();
  const hKey = `${hY}-${String(hM).padStart(2, "0")}-${String(hD).padStart(2, "0")}`;
  const todayDayHref = `/calendar/${hY}/${hM}/${hD}${athleteQuery}`;
  const todayWeekHref = `/calendar/vecka/${hKey}${athleteQuery}`;
  const todayMonthHref = `/calendar/${hY}/${hM}${athleteQuery}`;
  const todayYearHref = `/calendar/${hY}${athleteQuery}`;

  return (
    <div className="flex flex-1 flex-col gap-8 px-4 py-6 sm:px-6 sm:py-8">

      <CalendarNav
        current="month"
        title={`${SV_MONTHS[month - 1]} ${year}`}
        prevHref={`/calendar/${prevMonth.year}/${prevMonth.month}${athleteQuery}`}
        nextHref={`/calendar/${nextMonth.year}/${nextMonth.month}${athleteQuery}`}
        jumpDate={todayKey}
        dayHref={todayDayHref}
        weekHref={todayWeekHref}
        monthHref={todayMonthHref}
        blockHref={blockHrefFor(allBlocks, todayKey, athleteQuery)}
        yearHref={todayYearHref}
        athleteId={scoped.role === "coach" ? scopedUserId : undefined}
      />

      <BlockBand
        blocks={(blockRows ?? []) as unknown as BandBlock[]}
        from={monthStart}
        to={monthEndExclusive}
      />

      <PeriodStatTiles sessions={monthSessions} compliance={monthCompliance} />

      {/* Dagboken skickas in härifrån (2026-11-24) — kalendern är där
          dagboken syns, så det är här man letar efter hur den kommer in. */}
      <Link
        href={`/dagbok${athleteQuery}`}
        className="-mt-4 self-start text-sm text-[var(--ink-2)] underline underline-offset-2"
      >
        Skicka in träningsdagboken (PDF)
      </Link>

      <AvailabilityBand
        periods={(availabilityRows ?? []) as AvailabilityPeriod[]}
        className="-mb-2"
      />

      <div className="grid grid-cols-7 gap-px overflow-hidden rounded-lg border border-[var(--line)] bg-[var(--line)] text-xs">
        {SV_WEEKDAYS_SHORT.map((wd) => (
          <div
            key={wd}
            className="bg-[var(--surface-raised)] px-2 py-1 text-center font-medium text-[var(--ink-3)]"
          >
            {wd}
          </div>
        ))}
        {cells.map((day, i) => {
          if (day === null) {
            return (
              <div
                key={`empty-${i}`}
                className="min-h-24 bg-[var(--surface)]"
              />
            );
          }
          const key = dateKey(year, month, day);
          const done = sessionsByDay.get(key) ?? [];
          const planned = plannedByDay.get(key) ?? [];
          const diaryStatus = diaryByDay.get(key) ?? null;
          const comps = unmatchedCompetitions(done, competitionsByDay.get(key) ?? []);
          // Historik visar bara vad som faktiskt gjordes; framåt i tiden
          // (fram till och med idag, om inget redan är genomfört) visas i
          // stället vad som är planerat. Samma gräns som årsvyn (YearGrid).
          // Idag och framåt visas det som återstår av planen, också när ett
          // av dagens pass redan är gjort (2026-11-30): förut försvann
          // kvällens pass ur rutan så fort morgonens var loggat. Samma
          // parning som Idag (lib/pair-plan.ts).
          const remaining =
            key >= todayKey
              ? pairPlanDone(planned, done, (p) => p.workout_type, (s) => s.category)
                  .filter((r) => r.plan && !r.done && r.plan.workout_type !== "rest")
                  .map((r) => r.plan!)
              : [];
          const showPlanned = remaining.length > 0;

          return (
            <Link
              key={key}
              href={`/calendar/${year}/${month}/${day}${athleteQuery}`}
              className="flex min-h-24 flex-col gap-1 bg-[var(--surface)] p-2 hover:bg-[var(--surface-raised)]"
            >
              <span className="text-[var(--ink-3)]">{day}</span>

              {comps.map((c, ci) => (
                <span
                  key={`comp-${ci}`}
                  className={`inline-flex w-fit items-center rounded px-1.5 py-0.5 text-[10px] font-medium ${COMPETED_BADGE_COLOR}`}
                >
                  {c.priority} · {c.name}
                </span>
              ))}

              {/* Delad med vecko-, block- och dagvyn (components/DiaryMarkers)
                  så att en dag ser likadan ut oavsett horisont. Tidigare låg
                  en egen kopia här som ritade "Träning" i --day-trained, ett
                  grönt som ligger ΔE 12 från tröskelgrönt och därför lästes
                  som ett tröskelpass. */}
              <DiaryMarkers
                dayType={diaryStatus}
                sessionLog={diaryLogByDay.get(key) ?? null}
                hasSessions={done.length > 0}
                compact
              />

              {done.map((s) => (
                <span
                  key={s.id}
                  className="flex items-center gap-1.5 text-[11px] text-[var(--foreground)]"
                >
                  <PassMarker type={s.category} planned={false} />
                  {typeLabel(s.category)}
                </span>
              ))}

              {showPlanned &&
                remaining.map((p) => (
                  <span
                    key={p.id}
                    className="flex items-center gap-1.5 text-[11px] text-[var(--ink-3)]"
                  >
                    <PassMarker type={p.workout_type} planned />
                    {typeLabel(p.workout_type)}
                  </span>
                ))}
            </Link>
          );
        })}
      </div>
    </div>
  );
}
