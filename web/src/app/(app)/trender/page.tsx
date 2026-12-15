import { fetchEasyParts } from "@/lib/quality-split";
import Link from "next/link";
import { PageHeader } from "@/components/ui/Page";
import { Eyebrow, HowCalculated } from "@/components/ui/Explain";
import { fetchSameSessions } from "@/lib/same-session";
import { SameSessionTable } from "@/components/SameSessionTable";
import { formatDateShort, formatNumber } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";
import { getScopedProfile, resolveScopedUserId } from "@/lib/auth-scope";
import { buildInsights, insightsForPhase } from "@/lib/insights";
import { InsightCard } from "@/components/InsightCard";
import { IntensityChart, type IntensityWeek } from "@/components/charts/IntensityChart";
import { correctedLapDistance, namedRepDistances } from "@/lib/workout-name";
import {
  labSourceName,
  loadLatestLabZoneSet,
  sumZoneSources,
} from "@/lib/zone-sources";
import { computeEfficiencyPoints } from "@/lib/efficiency";
import {
  EMPTY_THRESHOLD_PROFILE,
  PHASE_INTENSITY_MODEL,
  addZoneSeconds,
  bandsFromZones,
  emptyZoneSeconds,
  type ThresholdProfile,
  type ZoneSeconds,
} from "@/lib/intensity";
import {
  SESSION_ACTIVITY_COLUMNS,
  groupActivitiesIntoSessions,
  type SessionActivity,
  type TrainingSession,
} from "@/lib/sessions";
import { coefficientOfVariation, isoWeekStart, median, percentile, weekLabel } from "@/lib/stats-utils";
import { EasyDiscipline } from "@/components/EasyDiscipline";
import { LoadStrip } from "@/components/LoadStrip";
import { TrainingGears } from "@/components/TrainingGears";
import { Vo2maxCard } from "@/components/Vo2maxCard";
import { FormIntro } from "@/components/FormIntro";
import { ReportLinks, type AthleteReport } from "@/components/ReportLinks";

/** Rapporter publicerade före detta datum har raderade sidor, se frågan. */
const REPORTS_FROM = "2026-10-05";
import { LactateCurve } from "@/components/LactateCurve";
import { computeVo2maxTrend, vo2maxVerdict } from "@/lib/vo2max";
import { CollapsibleSection } from "@/components/ui/CollapsibleSection";
import {
  computeTrainingGears,
  gearVerdict,
  GEAR_COLOR_VAR,
  GEAR_PURPOSE,
  gearSessionPeaks,
  intervalSessionMaxima,
  INTERVAL_MIN_REP_SECONDS,
  trimWarmupCooldown,
  warmupCooldownLapIndexes,
  type Gear,
  type GearKey,
  type GearRep,
} from "@/lib/training-gears";
import { GearSessionChart } from "@/components/charts/GearSessionChart";
import { SignalChart } from "@/components/charts/SignalChart";
import { fetchRecoverySignals } from "@/lib/recovery-signals";
import { computeEasyDiscipline, easyBandFrom } from "@/lib/easy-discipline";
import { computeLoadRamp, RAMP_WARN } from "@/lib/load-ramp";
import {
  computeContinuityStreaks,
  type ContinuitySession,
  type InterruptionDay,
} from "@/lib/continuity";
import {
  paceBasisFromGoal,
  paceBasisFromRace,
  pickRacePace,
  RACE_PACE_MONTHS,
  type RaceResultRow,
} from "@/lib/race-pace";
import type { SignatureLap } from "@/lib/session-signature";
import { addDays as planAddDays, type PhaseType } from "@/lib/planning";
import { matchPlanToSessions, summarizeCompliance, type PlannedWorkout } from "@/lib/plan-matching";
import { ComplianceCard } from "@/components/ComplianceCard";
import {
  buildWeekSeries,
  buildWeekSeriesForRange,
  toDateKey,
  weekRangeLabel,
} from "@/lib/week-series";
import { getViewMode } from "@/lib/view-mode";
import { loadThresholdHistory, thresholdSegments, thresholdsOn } from "@/lib/threshold-history";

const WEEK_OPTIONS = [12, 26, 52] as const;
type WeekOption = (typeof WEEK_OPTIONS)[number];

type SeasonBlockRow = {
  id: string;
  name: string;
  phase: PhaseType;
  start_date: string;
  end_date: string;
  focus: string | null;
};

/** Tävlingsdagar: `competitions`/`competition_events` (idrottarens egna
 * importerade resultat), INTE `activities.category === "race"`. Alice bär
 * aldrig klockan under själva loppet på bana — bara uppvärmning och nerjogg
 * spelas in, och ingetdera matchar tävlingsdetekteringen i databasen
 * (`supabase/migrations/20260725120000_activity_category.sql`). Så för
 * banlopp (majoriteten av hennes tävlingar) är `activities` blind för att en
 * tävling ens ägde rum. Vid terränglöpning/väg bär hon klockan hela loppet,
 * så där FINNS en riktig `category==="race"`-aktivitet — den täcks då redan
 * in via `competitions` om resultatet är importerat, annars fångas den av
 * unionen i `buildRaceDays` nedan.
 *
 * `competitions` är alltså den auktoritativa källan för "ägde en tävling
 * rum den här dagen"; Garmin-taggade race-pass är bara ett komplement för
 * dagar som (ännu) saknar ett importerat resultat. */
/** Hämtar alla varv för en uppsättning aktiviteter.
 *
 * PostgREST returnerar som standard högst 1000 rader, och varvfrågan hade
 * ingen paginering: en 52-veckorsvy med 3131 varv kapades tyst till 1000, så
 * passkvalitetsvyn byggde sina jämförelser på ungefär en tredjedel av
 * underlaget utan att säga något. Felet syntes inte i 12-veckorsvyn, som
 * ligger under gränsen.
 *
 * Aktiviteterna chunkas dessutom: `in.(...)` hamnar i frågesträngen, och
 * flera hundra uuid:n blir en URL ingen vill felsöka.
 */
const SPLIT_PAGE_SIZE = 1000;
const ACTIVITY_CHUNK = 80;

async function fetchAllSplits(
  supabase: Awaited<ReturnType<typeof createClient>>,
  activityIds: string[],
): Promise<SignatureLap[]> {
  const out: SignatureLap[] = [];
  for (let i = 0; i < activityIds.length; i += ACTIVITY_CHUNK) {
    const chunk = activityIds.slice(i, i + ACTIVITY_CHUNK);
    for (let from = 0; ; from += SPLIT_PAGE_SIZE) {
      const { data } = await supabase
        .from("activity_splits")
        .select(
          "activity_id, split_index, split_type, distance_meters, duration_seconds, avg_hr, max_hr, hr_second_half, hr_end",
        )
        .in("activity_id", chunk)
        .order("activity_id")
        .order("split_index")
        .range(from, from + SPLIT_PAGE_SIZE - 1);
      const rows = (data ?? []) as SignatureLap[];
      out.push(...rows);
      if (rows.length < SPLIT_PAGE_SIZE) break;
    }
  }
  return out;
}

export default async function TrendsPage({
  searchParams,
}: {
  searchParams: Promise<{
    weeks?: string;
    block?: string;
    /** Fas 0-uppföljning: vilken löpare en coach tittar på just nu — samma
     * mönster som /sasongsoversikt, se lib/auth-scope.ts. */
    athlete?: string;
  }>;
}) {
  const { weeks: weeksParam, block: blockParam, athlete: athleteParam } = await searchParams;
  const weeksNum = Number(weeksParam);
  const weeks: WeekOption = (WEEK_OPTIONS as readonly number[]).includes(weeksNum)
    ? (weeksNum as WeekOption)
    : 12;

  const supabase = await createClient();
  const scoped = await getScopedProfile(supabase);
  if (!scoped) return null;
  const runnerMode = scoped.role === "coach" && (await getViewMode()) === "runner";
  const scopedUserId = resolveScopedUserId(scoped, athleteParam, runnerMode);
  const athleteQuery = scoped.role === "coach" ? `&athlete=${scopedUserId}` : "";
  const todayKey = toDateKey(new Date());

  // P1.5: träningsblock som tidsenhet. Block är kopplade till löpare via
  // season_block_athletes (samma block kan gälla flera löpare), inte
  // user_id — se migration 20260816100000. Blocken hämtas alltid (billigt,
  // en rad per block) så att både väljaren och jämförelseläget kan använda
  // dem, oavsett om ett block faktiskt är valt just nu. Bara påbörjade block
  // visas som väljare — ett framtida planerat block har per definition ingen
  // data att visa, och skulle bara se trasigt ut om man klickade på det.
  /* En fråga, inte två i rad.
   *
   * Låg tidigare som season_block_athletes → .in("id", blockIds) →
   * season_blocks, alltså två sekventiella nätverksrundor där den andra bara
   * väntade på id:n från den första. PostgREST kan filtrera på en inbäddad
   * resurs med !inner, vilket gör samma sak i en runda.
   *
   * Verifierat mot produktionsdatan innan bytet: båda varianterna ger exakt
   * samma 11 block för samma löpare. */
  const { data: blockRows } = await supabase
    .from("season_blocks")
    .select("id, name, phase, start_date, end_date, focus, season_block_athletes!inner(athlete_id)")
    .eq("season_block_athletes.athlete_id", scopedUserId)
    .lte("start_date", todayKey)
    .order("start_date", { ascending: false });
  const blocks: SeasonBlockRow[] = blockRows ?? [];
  const activeBlock = blockParam ? (blocks.find((b) => b.id === blockParam) ?? null) : null;

  // Blockvyn byter ut det rullande fönstret mot blockets egna datum — allt
  // nedanför (ComboChart, IntensityChart, EfficiencyChart, korrelationerna)
  // är redan generiskt över "en serie perioder mellan startDate och nu", så
  // det enda som behöver bytas ut är själva fönstret.
  const weekSeries = activeBlock
    ? buildWeekSeriesForRange(activeBlock.start_date, activeBlock.end_date)
    : buildWeekSeries(weeks);
  const startDate = activeBlock ? activeBlock.start_date : weekSeries[0];
  // Exklusiv övre gräns — bara satt i blockvy. Utan block gäller "fram till
  // nu", precis som tidigare.
  const endDateExclusive = activeBlock
    ? toDateKey(planAddDays(new Date(`${activeBlock.end_date}T00:00:00`), 1))
    : null;

  // Tröskelkolumnerna (P0.3b) kan saknas i databasen när migrationen ännu inte
  // är körd. Den frågan får därför gå separat och felet sväljas: sidan ska
  // fungera utan dem, bara med en tydligare brasklapp om zongränserna.
  const [
    { data: activityRows },
    { data: diaryEntries },
    profileResult,
    { data: plannedRows },
    { data: reportRows },
  ] = await Promise.all([
    (() => {
      let q = supabase
        .from("activities")
        .select(SESSION_ACTIVITY_COLUMNS)
        .eq("user_id", scopedUserId)
        .gte("start_time", startDate);
      if (endDateExclusive) q = q.lt("start_time", endDateExclusive);
      return q.order("start_time");
    })(),
    (() => {
      let q = supabase
        .from("diary_entries")
        .select("entry_date, day_type, notes")
        .eq("user_id", scopedUserId)
        .gte("entry_date", startDate);
      if (endDateExclusive) q = q.lt("entry_date", endDateExclusive);
      return q.order("entry_date");
    })(),
    supabase
      .from("profiles")
      .select(
        "threshold_hr_low, threshold_hr_high, max_hr, lt1_hr, lt2_hr, goal_event, goal_seconds, lt2_source, lt2_measured_on",
      )
      .eq("id", scopedUserId)
      .maybeSingle(),
    // K2: bara hämtad i blockvy — efterlevnad hör bara hemma där (se
    // ComplianceCard och tranarperspektiv.md K2 punkt 5), så ett rullande
    // fönster utan block slipper en fråga den inte använder.
    activeBlock
      ? supabase
          .from("planned_workouts")
          .select(
            "id, scheduled_date, slot, workout_type, title, target_distance_meters, target_duration_seconds",
          )
          .eq("user_id", scopedUserId)
          .gte("scheduled_date", startDate)
          .lt("scheduled_date", endDateExclusive as string)
      : Promise.resolve({ data: [] as PlannedWorkout[] | null }),
    // Tävlingsdagar från idrottarens egna importerade resultat, inte Garmin
    // — se kommentaren vid buildRaceDays.
    // Djupanalyser (rapporter publicerade utanför appen). Bara från
    // 2026-10-05: de två rapporterna före dess byggde på pulszoner som
    // tröskeltestet visade var fel, och deras sidor är raderade — raderna
    // finns kvar men skulle bli döda länkar.
    supabase
      .from("athlete_reports")
      .select("id, title, url, summary, published_on, body_md")
      .eq("user_id", scopedUserId)
      .gte("published_on", REPORTS_FROM)
      .order("published_on", { ascending: false }),
  ]);

  const profileRow = profileResult.error ? null : profileResult.data;

  /* Trösklarna som gällde i periodens slut, inte dagens (2026-12-15, begärt:
     ett nytt aktivt stegtest gäller inte bakåt). Byttes de under perioden
     räknar de tröskelbaserade delarna — pulsvyn i växlarna och pulsen på
     distanspassen — bara pass från bytet; graferna över tid ritar varje
     periods trösklar för sig. Se lib/threshold-history.ts. */
  const thresholdHistory = await loadThresholdHistory(supabase, scopedUserId);
  const periodEndKey = activeBlock && activeBlock.end_date < todayKey ? activeBlock.end_date : todayKey;
  const profileThresholds = { lt1Hr: profileRow?.lt1_hr ?? null, lt2Hr: profileRow?.lt2_hr ?? null };
  const periodThresholds = thresholdsOn(thresholdHistory, profileThresholds, periodEndKey);
  const thresholdsFrom = periodThresholds.from && periodThresholds.from > startDate ? periodThresholds.from : null;
  const thresholdsFromNote = thresholdsFrom
    ? `Räknar bara pass från ${formatDateShort(thresholdsFrom)}, då trösklarna från det aktiva stegtestet började gälla. Pass före det hade andra trösklar.`
    : null;
  const segments = thresholdSegments(thresholdHistory, profileThresholds, startDate, periodEndKey);

  const thresholdProfile: ThresholdProfile = profileRow
    ? {
        thresholdHrLow: profileRow.threshold_hr_low ?? null,
        thresholdHrHigh: profileRow.threshold_hr_high ?? null,
        maxHr: profileRow.max_hr ?? null,
        lt1Hr: periodThresholds.lt1Hr,
        lt2Hr: periodThresholds.lt2Hr,
      }
    : EMPTY_THRESHOLD_PROFILE;

  // --- Pass, inte aktiviteter (P0.5/1.3) -------------------------------------
  // SESSION_ACTIVITY_COLUMNS är en runtime-sträng, så Supabase-klienten kan
  // inte härleda radtypen och faller tillbaka på GenericStringError[]. Kolumn-
  // listan och SessionActivity definieras bredvid varandra i lib/sessions.ts
  // och hålls i synk där — därför är omvägen via unknown säker här.
  const sessions: TrainingSession[] = groupActivitiesIntoSessions(
    (activityRows ?? []) as unknown as SessionActivity[],
  );

  const sessionsByWeek = new Map<string, TrainingSession[]>();
  for (const session of sessions) {
    const wk = isoWeekStart(session.date);
    sessionsByWeek.set(wk, [...(sessionsByWeek.get(wk) ?? []), session]);
  }

  // --- Varven för växlarna och passgraferna ---------------------------------
  // Bara passens dominerande aktivitet: det är den som bär kvalitetsarbetet,
  // och uppvärmningens och nerjoggens varv används inte (se loopen nedan).
  const activityIds = sessions.map((s) => s.dominantActivity.id);

  const gearReps: GearRep[] = [];
  /** Aktiviteter med minst ett aktivt varv — skiljer "saknar varvdata" från
   * "inga rep klarar golvet" i listan under tröskelgrafen. */
  const activitiesWithActiveLaps = new Set<string>();
  if (activityIds.length > 0) {
    const lapRows = await fetchAllSplits(supabase, activityIds);

    const lapsByActivity = new Map<string, SignatureLap[]>();
    for (const lap of lapRows) {
      lapsByActivity.set(lap.activity_id, [...(lapsByActivity.get(lap.activity_id) ?? []), lap]);
    }

    /* Nyckelpassen (återkommande pass grupperade på signatur, med
     * components/SessionQuality.tsx) visades tidigare i tröskel- och
     * intervallsektionerna. Borttagna ur vyn 2026-10-08 för att förenkla
     * sidan — komponenten och lib/session-signature.ts finns kvar för när de
     * behövs igen: groupBySignature(toOccurrence(...)) över lapsByActivity. */

    /* Växlarnas underlag ur samma varv som signaturerna redan hämtat.
     *
     * Bara varven ur passets *dominerande* aktivitet räknas. Ett
     * intervallpass består ofta av tre aktiviteter — uppvärmning, huvudpass,
     * nerjogg — och alla tre ärver passets kategori. Tar man varv från alla
     * hamnar uppvärmningens kilometrar bland intervallrepetitionerna: mätt
     * så sjönk intervallernas undre kvartil från 181 till 171 slag, alltså
     * tio slag av ren uppvärmning. Dominerande aktivitet är den som avgjorde
     * kategorin, och därmed den som bär kvalitetsarbetet. */
    for (const session of sessions) {
      if (session.category !== "threshold" && session.category !== "interval") continue;
      // Sträckan i passnamnet vinner över GPS:en när de ligger nära varandra:
      // "10x400m" på bana är 400 m även när klockan säger 392 (lib/workout-name.ts).
      const named = namedRepDistances(session.dominantActivity.name);
      const sessionReps: GearRep[] = [];
      const laps = [...(lapsByActivity.get(session.dominantActivity.id) ?? [])].sort(
        (a, b) => a.split_index - b.split_index,
      );
      // Uppvärmning och nerjogg avgränsade av vilovarven, samma regel som
      // dagvyn (merged_splits).
      const edges = warmupCooldownLapIndexes(laps);
      for (const lap of laps) {
        if (lap.split_type !== "active") continue;
        activitiesWithActiveLaps.add(session.dominantActivity.id);
        if (edges.has(lap.split_index)) continue;
        if (lap.distance_meters == null || lap.avg_hr == null) continue;
        if (lap.duration_seconds == null) continue;
        // Oavsiktliga varvtryck bort före kanttrimningen — ett 7-sekundersvarv
        // sist i passet skulle annars skymma nerjoggen före det.
        if (lap.duration_seconds < INTERVAL_MIN_REP_SECONDS) continue;
        sessionReps.push({
          category: session.category,
          distanceMeters: correctedLapDistance(lap.distance_meters, named),
          durationSeconds: lap.duration_seconds,
          avgHr: lap.avg_hr,
          maxHr: lap.max_hr,
          secondHalfHr: lap.hr_second_half ?? null,
          endHr: lap.hr_end ?? null,
          sessionId: session.dominantActivity.id,
          date: session.date,
          sessionName: session.dominantActivity.name,
        });
      }
      // Uppvärmning och nerjogg som Garmin märkt som aktiva varv.
      gearReps.push(...trimWarmupCooldown(sessionReps));
    }
  }

  // --- C. Formkurva (P1.4) — beräknad på passnivå, aldrig per aktivitet -----
  // Delad med /dashboard (lib/efficiency.ts) — samma pass-urval och formel överallt.
  const efPoints = computeEfficiencyPoints(sessions);

  // Veckans EF som eget lager i huvudgrafen — "fart" i Almgrens fyra axlar.
  const efByWeek = new Map<string, number[]>();
  for (const point of efPoints) {
    const wk = isoWeekStart(point.date);
    // Meter per hjärtslag, samma enhet som formkurvan visar.
    efByWeek.set(wk, [...(efByWeek.get(wk) ?? []), point.ef * 60]);
  }
  const efWeekly = weekSeries.map((wk) => median(efByWeek.get(wk) ?? []));


  const vo2max = computeVo2maxTrend(sessions);
  // Vilopuls, HRV och puls vid distansfart — separata linjer, inget
  // formindex (se lib/recovery-signals.ts för varför).
  const signals = await fetchRecoverySignals(supabase, scopedUserId, weekSeries);

  // --- B. Intensitetsfördelning (P1.3) --------------------------------------
  const intensityWeeks: IntensityWeek[] = weekSeries.map((wk) => {
    const zoneSeconds: ZoneSeconds = emptyZoneSeconds();
    for (const session of sessionsByWeek.get(wk) ?? []) {
      zoneSeconds[0] += session.hrZone1Seconds;
      zoneSeconds[1] += session.hrZone2Seconds;
      zoneSeconds[2] += session.hrZone3Seconds;
      zoneSeconds[3] += session.hrZone4Seconds;
      zoneSeconds[4] += session.hrZone5Seconds;
    }
    return { key: wk, label: weekLabel(wk), fullLabel: weekRangeLabel(wk), zoneSeconds };
  });

  const sessionsWithZoneData = sessions.filter((s) => s.hrZoneTotalSeconds > 0).length;

  // Samma veckor mot uppmätta zoner (lib/zone-sources.ts). Har löparen en
  // uppmätt zonuppsättning ersätter de klockans zoner helt.
  const labZoneSet = await loadLatestLabZoneSet(supabase, scopedUserId);
  const zoneSourceTotals = sumZoneSources(sessions);
  const labIntensityWeeks: IntensityWeek[] | null =
    labZoneSet && zoneSourceTotals.lab
      ? weekSeries.map((wk) => {
          const zoneSeconds: ZoneSeconds = emptyZoneSeconds();
          for (const session of sessionsByWeek.get(wk) ?? []) {
            if (session.labZoneSeconds) addZoneSeconds(zoneSeconds, session.labZoneSeconds);
          }
          return { key: wk, label: weekLabel(wk), fullLabel: weekRangeLabel(wk), zoneSeconds };
        })
      : null;
  const labCoverage =
    labIntensityWeeks && zoneSourceTotals.sessionsWithLab < zoneSourceTotals.sessionsWithGarmin
      ? `${zoneSourceTotals.sessionsWithLab} av ${zoneSourceTotals.sessionsWithGarmin} pass med puls`
      : null;

  // L3 (docs/tranarloopen.md): insikterna överst gör att man slipper skumma
  // sidans sex sektioner för att veta vad som är värt att titta närmare på.
  // Andelen räknas som tid i zon 4+5 av veckans totala pulstid — samma
  // definition som Tröskel+-måttet använder.
  const thresholdShareWeekly = (labIntensityWeeks ?? intensityWeeks).map((w) => {
    const total = w.zoneSeconds.reduce((a, b) => a + b, 0);
    return total > 0 ? (w.zoneSeconds[3] + w.zoneSeconds[4]) / total : null;
  });
  const blockInsights = insightsForPhase(
    buildInsights({
      efWeekly,
      thresholdShareWeekly,
      thresholdShareSource: labIntensityWeeks && labZoneSet ? labSourceName(labZoneSet) : null,
    }),
    "block",
  );

  // --- P1.5: konsekvens inom blocket ------------------------------------
  // Variationskoefficienten för veckobelastning — Almgrens "quite consistent
  // within that period" (2.3 i insikter-roadmapen). Bara meningsfull när
  // fönstret är ett faktiskt block: en rullande 12-veckorsvy blandar per
  // definition olika träningsfaser och en låg/hög CV där säger inget om
  // konsekvens, bara att fönstret råkar spänna över olika sorters veckor.
  // Veckans totala träningsbelastning. Stackades tidigare per passkategori
  // för huvudgrafen — den grafen är borta och ingen läser fördelningen, så
  // bara summan räknas ut.
  const weeklyLoadTotals = weekSeries.map((wk) =>
    (sessionsByWeek.get(wk) ?? []).reduce(
      (sum, session) => sum + Math.max(session.trainingLoad, 0),
      0,
    ),
  );
  const loadCv =
    activeBlock && weeklyLoadTotals.filter((v) => v > 0).length >= 2
      ? coefficientOfVariation(weeklyLoadTotals)
      : null;

  // Uppvärmning och nerjogg i tröskelpass står som distans i kortets lista.
  const blockEasyParts = activeBlock
    ? await fetchEasyParts(supabase, scopedUserId, sessions)
    : new Map();

  // --- K2: efterlevnad inom blocket --------------------------------------
  // Samma fråga som CV ovan svarar på indirekt ("var träningen jämn"), fast
  // rakt på sak: "blev det gjort". Bara i blockvy, se kommentaren vid
  // planned_workouts-frågan ovan. `sessions`/`diaryEntries` täcker redan
  // exakt blockets fönster (startDate–endDateExclusive), så ingen ny fråga
  // mot databasen behövs utöver planned_workouts.
  const blockCompliance = activeBlock
    ? summarizeCompliance(matchPlanToSessions((plannedRows ?? []) as PlannedWorkout[], sessions))
    : null;
  const blockDayTypeByDate = new Map<string, string | null>(
    (diaryEntries ?? []).map((e) => [e.entry_date as string, e.day_type as string | null]),
  );

  // --- Måltempo -----------------------------------------------------------
  // Egen fråga, med eget fönster: den valda perioden kan sakna lopp helt
  // (ett förberedelseblock gör det per definition), men träningen i den
  // syftar ändå mot en loppfart. Därför 24 månader bakåt från i dag,
  // oberoende av periodväljaren.
  const racePaceFrom = toDateKey(
    new Date(
      new Date(`${todayKey}T00:00:00`).setMonth(
        new Date(`${todayKey}T00:00:00`).getMonth() - RACE_PACE_MONTHS,
      ),
    ),
  );
  const { data: raceResultRows } = await supabase
    .from("competition_events")
    .select("event, result_seconds, competitions!inner(competition_date, user_id)")
    .eq("competitions.user_id", scopedUserId)
    .gte("competitions.competition_date", racePaceFrom)
    .not("result_seconds", "is", null);

  const racePace = pickRacePace(
    ((raceResultRows ?? []) as unknown as {
      event: string;
      result_seconds: number | null;
      competitions: { competition_date: string };
    }[]).map<RaceResultRow>((r) => ({
      event: r.event,
      result_seconds: r.result_seconds,
      competition_date: r.competitions.competition_date,
    })),
  );

  const paceBasis =
    paceBasisFromGoal(
      profileRow?.goal_event ?? null,
      profileRow?.goal_seconds != null ? Number(profileRow.goal_seconds) : null,
    ) ?? paceBasisFromRace(racePace);
  const thresholdSessions = thresholdsFrom ? sessions.filter((s) => s.date >= thresholdsFrom) : sessions;
  const thresholdReps = thresholdsFrom ? gearReps.filter((r) => (r.date ?? "") >= thresholdsFrom) : gearReps;
  const gearsAll = computeTrainingGears(
    sessions,
    gearReps,
    thresholdProfile.lt1Hr,
    thresholdProfile.lt2Hr,
    thresholdProfile.maxHr,
    // Målet går före personbästa: träningsfarter ska utgå från vad löparen
    // siktar mot. Båda räknas om till 1500-ekvivalent först, så multiplarna
    // fungerar oavsett målgren.
    paceBasis,
  );
  // Pulsvyn bara på pass med periodens trösklar; fartvyn på hela perioden.
  const gearsHr = thresholdsFrom
    ? computeTrainingGears(thresholdSessions, thresholdReps, thresholdProfile.lt1Hr, thresholdProfile.lt2Hr, thresholdProfile.maxHr, null)
    : gearsAll;
  const gears =
    gearsAll || gearsHr
      ? {
          lt1: thresholdProfile.lt1Hr,
          lt2: thresholdProfile.lt2Hr,
          pace: gearsAll?.pace ?? null,
          hr: gearsHr?.hr
            ? { ...gearsHr.hr, source: thresholdsFromNote ? `${gearsHr.hr.source} ${thresholdsFromNote}` : gearsHr.hr.source }
            : null,
        }
      : null;
  // Domarna i sektionsrubrikerna är pulsbaserade. Saknas pulsvyn faller de
  // tillbaka på fartvyns växlar, som har samma nycklar.
  /* Aggregatet för hopfällt läge: hur nära varandra tröskel och intervall
     ligger. Det är växeldiagrammets huvudtal — är skillnaden liten tränas
     samma sak två gånger i veckan under olika namn. */


  const gearByKey = new Map<GearKey, Gear>(
    ((gears?.hr ?? gears?.pace)?.gears ?? []).map((g) => [g.key, g]),
  );

  const sameSessions = await fetchSameSessions(supabase, scopedUserId, todayKey, {
    from: startDate,
    to: activeBlock && activeBlock.end_date < todayKey ? activeBlock.end_date : todayKey,
  });

  // Intervall: passets högsta puls under repen (begärt 2026-11-21), inte
  // medianen av slutpulsen. Raden och grafens streckade linje visar medianen
  // av passens toppar, så att alla tre talen är samma mått.
  const intervalPeaks = intervalSessionMaxima(gearReps);
  const intervalPeriodMedian =
    intervalPeaks.length > 0 ? Math.round(percentile(intervalPeaks.map((p) => p.hr), 0.5) as number) : null;
  const thresholdPeaks = gearSessionPeaks(gearReps, "threshold");
  const thresholdPeriodMedian =
    gears?.hr?.gears.find((g) => g.key === "troskel")?.actual?.median ?? null;
  /* Tröskelpass som inte kan ritas ska ändå synas, inte falla bort i tysthet. */
  const measuredThresholdIds = new Set(thresholdPeaks.map((p) => p.sessionId));
  const unmeasuredThreshold = sessions
    .filter(
      (s) => s.category === "threshold" && !measuredThresholdIds.has(s.dominantActivity.id),
    )
    .map((s) => ({
      date: s.date,
      name: s.dominantActivity.name,
      reason: activitiesWithActiveLaps.has(s.dominantActivity.id)
        ? "inget rep på minst 400 m och en minut"
        : "saknar varvdata",
    }))
    .sort((a, b) => (a.date < b.date ? -1 : 1));
  /* En linje per period med egna trösklar, så att ett nytt test inte ritas
     bakåt över pass som gjordes före det. */
  const hrMarkers = (values: [number | null, string][]) =>
    values.flatMap(([, label]) =>
      segments
        .map((seg) => ({
          value: label === "LT1" ? seg.lt1Hr : seg.lt2Hr,
          label,
          ...(segments.length > 1 ? { from: seg.from, to: seg.to } : {}),
        }))
        .filter((m): m is { value: number; label: string; from?: string; to?: string } => m.value != null),
    );

  // --- Är lugnt verkligen lugnt? -----------------------------------------
  // Kringgår Garmins zonhinkar helt — bara passets snittpuls mot ett band ur
  // profilen. Se lib/easy-discipline.ts för varför zonandelarna inte duger
  // till just den frågan.
  const easyDiscipline = computeEasyDiscipline(
    thresholdSessions,
    easyBandFrom(thresholdProfile.lt1Hr, thresholdProfile.maxHr),
  );

  // --- Rampen -------------------------------------------------------------
  // Ersätter det staplade belastningsdiagrammet. Innevarande vecka utesluts
  // av computeLoadRamp — en halvfärdig vecka mot fyra hela visar alltid fall.
  /* --- Svit utan sjukdom eller skada ------------------------------------
   * Egen fråga med eget fönster: en svit är per definition längre än den
   * valda perioden. Tre år bakåt, samma gräns som dashboarden använder, så
   * att båda vyerna räknar på samma underlag och inte kan visa olika svitar.
   * Bara datum och dagtyp hämtas — passens innehåll behövs inte här. */
  const streakFrom = toDateKey(
    new Date(new Date(`${todayKey}T00:00:00`).getTime() - 3 * 365 * 86_400_000),
  );
  const [{ data: streakActivityRows }, { data: streakDiaryRows }] = await Promise.all([
    supabase
      .from("activities")
      .select("start_time, category")
      .eq("user_id", scopedUserId)
      .gte("start_time", streakFrom)
      .order("start_time"),
    supabase
      .from("diary_entries")
      .select("entry_date, day_type")
      .eq("user_id", scopedUserId)
      .gte("entry_date", streakFrom)
      .in("day_type", ["sick", "injured"]),
  ]);

  const streaks = computeContinuityStreaks(
    ((streakDiaryRows ?? []) as { entry_date: string; day_type: string }[]).map<InterruptionDay>(
      (e) => ({ date: e.entry_date, dayType: e.day_type as "sick" | "injured" }),
    ),
    ((streakActivityRows ?? []) as { start_time: string; category: string | null }[]).map<
      ContinuitySession
    >((a) => ({ date: a.start_time.slice(0, 10), category: a.category ?? "easy" })),
    todayKey,
  );

  const loadRamp = computeLoadRamp(weekSeries, weeklyLoadTotals, isoWeekStart(todayKey));

  /* Aggregatet för hopfällt läge. Rampen är det enda av de tre talen som
     säger något utan att man öppnar sektionen. */
  const loadHeadline =
    loadRamp == null
      ? "För få veckor med belastning för att mäta steget."
      : loadRamp.change > RAMP_WARN
        ? `Senaste veckan +${Math.round(loadRamp.change * 100)} % mot veckorna innan — större ökning än tumregeln.`
        : loadRamp.change < -RAMP_WARN
          ? `Senaste veckan ${Math.round(loadRamp.change * 100)} % mot veckorna innan — en lugnare vecka.`
          : `Senaste veckan ${loadRamp.change > 0 ? "+" : ""}${Math.round(loadRamp.change * 100)} % mot veckorna innan, ett jämnt steg.`;

  // Fördelningen i perioden, ur samma veckor som intensitetsdiagrammet.
  const distribution = (() => {
    const z = emptyZoneSeconds();
    for (const w of labIntensityWeeks ?? intensityWeeks) addZoneSeconds(z, w.zoneSeconds);
    const b = bandsFromZones(z);
    const total = b.easy + b.middle + b.threshold;
    if (total <= 0) return null;
    return { easy: (b.easy / total) * 100, middle: (b.middle / total) * 100, threshold: (b.threshold / total) * 100 };
  })();

  return (
    <div className="flex flex-1 flex-col gap-8 px-4 py-6 sm:px-6 sm:py-8">

      <PageHeader
        title="Form"
        lead={`Hur träningen ligger mot dina trösklar, och vad testerna säger.${activeBlock?.focus ? ` Blockets fokus: ${activeBlock.focus}.` : ""}`}
      />
      {/* En väljare för perioden (2026-11-21): rullande veckor och block i
          samma lista, i stil med inställningsrutan på Blocket. Förut en
          fullbred knapprad för veckorna och en lös länklista för blocken,
          där ingen knapp var vald när ett block var det. */}
      <details className="group overflow-hidden rounded-[14px] border border-[var(--line)] bg-[var(--surface)] text-sm">
        <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-3.5 [&::-webkit-details-marker]:hidden">
          <span className="flex min-w-0 flex-col">
            <span className="text-xs text-[var(--ink-3)]">Period</span>
            <span className="truncate font-medium text-[var(--foreground)]">
              {activeBlock
                ? `${activeBlock.name} · ${formatDateShort(activeBlock.start_date)}–${formatDateShort(activeBlock.end_date)}`
                : `Senaste ${weeks} veckorna`}
            </span>
          </span>
          <span aria-hidden className="text-[var(--ink-3)] transition-transform group-open:rotate-90">›</span>
        </summary>
        <div className="flex flex-col border-t border-[var(--line)] px-3.5 py-1.5">
          {blocks.length > 0 && <span className="pt-1.5 text-xs text-[var(--ink-3)]">Block</span>}
          {[...blocks].sort((x, y) => y.start_date.localeCompare(x.start_date)).map((b) => {
            const on = activeBlock?.id === b.id;
            return (
              <Link
                key={b.id}
                href={`/trender?block=${b.id}${athleteQuery}`}
                aria-current={on ? "true" : undefined}
                className={`flex min-h-10 items-center justify-between gap-2 ${on ? "font-semibold text-[var(--foreground)]" : "text-[var(--ink-2)] hover:text-[var(--foreground)]"}`}
              >
                <span className="flex items-center gap-2">
                  <span aria-hidden className={`h-1.5 w-1.5 rounded-full ${on ? "bg-[var(--foreground)]" : "bg-transparent"}`} />
                  {b.name}
                </span>
                <span className="tabular text-xs text-[var(--ink-3)]">
                  {formatDateShort(b.start_date)}–{formatDateShort(b.end_date)} {b.end_date.slice(0, 4)}
                </span>
              </Link>
            );
          })}
          <span className="border-t border-[var(--line)] pt-2 text-xs text-[var(--ink-3)]">Rullande</span>
          {WEEK_OPTIONS.map((w) => {
            const on = !activeBlock && weeks === w;
            return (
              <Link
                key={w}
                href={`/trender?weeks=${w}${athleteQuery}`}
                aria-current={on ? "true" : undefined}
                className={`flex min-h-10 items-center gap-2 ${on ? "font-semibold text-[var(--foreground)]" : "text-[var(--ink-2)] hover:text-[var(--foreground)]"}`}
              >
                <span aria-hidden className={`h-1.5 w-1.5 rounded-full ${on ? "bg-[var(--foreground)]" : "bg-transparent"}`} />
                Senaste {w} veckorna
              </Link>
            );
          })}
        </div>
      </details>

      {/* Toppen är en dom, inte ett lager av nyckeltal. Här låg tidigare
          CV-rutan, efterlevnadskortet och fyra nyckeltal — ett dussin tal
          före första diagrammet, med Efterlevnad visad två gånger. CV och
          efterlevnad hör ihop med belastningen och ligger nu i "Håller jag
          ihop?" längst ner. Kvar överst: påståendena. */}
      {/* L3: påståenden före diagram. Sidan har sex sektioner — den här
          ytan säger vad som är värt att titta på, i stället för att man ska
          skumma alla för att upptäcka det själv. */}
      <ReportLinks reports={(reportRows ?? []) as AthleteReport[]} />

      {blockInsights.length > 0 && (
        <section className="flex flex-col gap-3">
          {blockInsights.map((i) => (
            <InsightCard
              key={i.id}
              headline={i.headline}
              detail={i.detail}
              href={i.href}
              tone={i.tone}
            />
          ))}
        </section>
      )}


      {/* ===== Läget · tre växlar (ny UX 2026-11-21) =====
          Ett kort, en rad per växel med medianpulsen till höger. Raden fälls
          ut till diagrammet med ett märke per pass. */}
      <section className="flex flex-col gap-2.5">
        <Eyebrow>Läget · tre växlar</Eyebrow>
        <div className="overflow-hidden rounded-[14px] border border-[var(--line)] bg-[var(--surface)]">
      {/* ===== Växel 1 ===== */}
      <CollapsibleSection
        variant="row"
        value={gearByKey.get("distans")?.actual?.median != null ? Math.round(gearByKey.get("distans")!.actual!.median) : undefined}
        title="Distans"
        accent={GEAR_COLOR_VAR.distans}
        meta={GEAR_PURPOSE.distans}
        headline={
          gearByKey.has("distans") ? (
            <span className="text-sm text-[var(--ink-2)]">
              {gearVerdict(gearByKey.get("distans") as Gear, gears?.lt1 ?? 0, gears?.lt2 ?? 0)}
            </span>
          ) : undefined
        }
      >
      {easyDiscipline && <EasyDiscipline data={easyDiscipline} note={thresholdsFromNote} />}

      </CollapsibleSection>

      {/* ===== Växel 2 ===== */}
      <CollapsibleSection
        variant="row"
        value={gearByKey.get("troskel")?.actual?.median != null ? Math.round(gearByKey.get("troskel")!.actual!.median) : undefined}
        title="Tröskel"
        accent={GEAR_COLOR_VAR.troskel}
        meta={GEAR_PURPOSE.troskel}
        headline={
          gearByKey.has("troskel") ? (
            <span className="text-sm text-[var(--ink-2)]">
              {gearVerdict(gearByKey.get("troskel") as Gear, gears?.lt1 ?? 0, gears?.lt2 ?? 0)}
            </span>
          ) : undefined
        }
      >
        <div className="flex flex-col gap-2">
          <h3 className="display text-lg leading-tight font-semibold text-[var(--foreground)]">
            Puls per tröskelpass
          </h3>
          <p className="max-w-3xl text-sm text-[var(--ink-2)]">
            Pulsen vid slutet av varje rep, ett pass per prick. Första repet räknas inte. Tryck för
            att se passet.
          </p>
          <GearSessionChart
            peaks={thresholdPeaks}
            markers={hrMarkers([
              [thresholdProfile.lt1Hr, "LT1"],
              [thresholdProfile.lt2Hr, "LT2"],
            ])}
            periodMedian={thresholdPeriodMedian}
            label="Puls per tröskelpass"
            emptyLabel="Inga tröskelpass med mätbara rep i perioden."
            fromDate={startDate}
            toDate={activeBlock ? activeBlock.end_date : todayKey}
            color={GEAR_COLOR_VAR.troskel}
          />
          {unmeasuredThreshold.length > 0 && (
            <div className="text-sm text-[var(--ink-2)]">
              <p>
                {unmeasuredThreshold.length === 1
                  ? "Ett tröskelpass i perioden går inte att mäta:"
                  : `${unmeasuredThreshold.length} tröskelpass i perioden går inte att mäta:`}
              </p>
              <ul className="mt-1 flex flex-col gap-0.5 text-[var(--ink-3)]">
                {unmeasuredThreshold.map((u) => (
                  <li key={`${u.date}-${u.name}`}>
                    <span className="tabular">{u.date}</span> · {u.name ?? "Namnlöst pass"} —{" "}
                    {u.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </CollapsibleSection>

      {/* ===== Växel 3 ===== */}
      <CollapsibleSection
        variant="row"
        value={intervalPeriodMedian ?? undefined}
        title="Intervall"
        accent={GEAR_COLOR_VAR.intervall}
        meta={GEAR_PURPOSE.intervall}
        headline={
          intervalPeriodMedian != null ? (
            <span className="text-sm text-[var(--ink-2)]">
              Högsta puls per pass, median {intervalPeriodMedian}
              {thresholdProfile.lt2Hr != null
                ? intervalPeriodMedian > thresholdProfile.lt2Hr
                  ? `, över anaerob tröskel ${thresholdProfile.lt2Hr}.`
                  : `, under anaerob tröskel ${thresholdProfile.lt2Hr}.`
                : "."}
            </span>
          ) : undefined
        }
      >
        <div className="flex flex-col gap-2">
          <h3 className="display text-lg leading-tight font-semibold text-[var(--foreground)]">
            Högsta puls per intervallpass
          </h3>
          <p className="max-w-3xl text-sm text-[var(--ink-2)]">
            Den högsta pulsen under passets rep, ett pass per prick. Strecket visar spannet mellan
            repens toppar. Uppvärmning och nerjogg räknas inte. Tryck för att se passet.
          </p>
          <GearSessionChart
            peaks={intervalPeaks}
            mode="max"
            markers={hrMarkers([[thresholdProfile.lt2Hr, "LT2"]])}
            periodMedian={intervalPeriodMedian}
            label="Högsta puls per intervallpass"
            emptyLabel="Inga intervallpass i perioden."
            fromDate={startDate}
            toDate={activeBlock ? activeBlock.end_date : todayKey}
            color={GEAR_COLOR_VAR.intervall}
          />
        </div>
      </CollapsibleSection>

        </div>
      {/* ===== Träningens tre växlar: kurvan ger ramen, diagrammet utfallet =====
          Ligger direkt under växelraderna (2026-11-23, begärt): förklaringen
          hör ihop med läget, inte längst ner på sidan.
          Sektionen visas ALLTID. Laktatkurvan och förklaringen av de tre
          formerna är kunskap, inte mätning — den som inte kopplat en klocka
          eller fyllt i trösklar ska ändå kunna läsa hur medeldistansträning
          hänger ihop. Diagrammet med eget utfall tillkommer när det finns
          underlag. */}
      <CollapsibleSection
        title="Om de tre växlarna"
        /* Sektionen undervisar — den analyserar inte adeptens träning. Det
           gör Distans, Tröskel och Intervall ovanför (begäran 2026-10-08). */
        meta="Distans, tröskel och intervall — vad de gör och varför"
        headline={
          <span className="text-sm text-[var(--ink-2)]">
            Så hänger träningsformerna ihop med laktatet och dina trösklar.
          </span>
        }
      >
        {/* Ramen först: vyn ska läsas som vägledning, inte som facit. */}
        <FormIntro
          lt1={thresholdProfile.lt1Hr}
          lt2={thresholdProfile.lt2Hr}
          lt2Source={(profileRow?.lt2_source as string | null) ?? null}
          lt2MeasuredOn={(profileRow?.lt2_measured_on as string | null) ?? null}
          hasGarminData={sessions.length > 0}
        />

        <LactateCurve lt1={gears?.lt1 ?? null} lt2={gears?.lt2 ?? null} />


        {gears && <TrainingGears data={gears} />}

      </CollapsibleSection>
        <HowCalculated>
          <p>
            Distans: snittpulsen per pass, distans- och långpass på minst 20 minuter. Tröskel och intervall:
            pulsen vid slutet av varje rep. Uppvärmning och nerjogg räknas bort. Banden kommer från dina
            trösklar.
          </p>
        </HowCalculated>
      </section>

      {/* ===== Fördelning ===== */}
      {distribution && (
        <section className="flex flex-col gap-2.5">
          <Eyebrow>Fördelning · {activeBlock ? activeBlock.name : `senaste ${weeks} veckorna`}</Eyebrow>
          <div className="flex flex-col gap-2.5 rounded-[14px] border border-[var(--line)] p-3.5">
            <div className="flex h-3.5 gap-0.5 overflow-hidden rounded" role="img" aria-label={`Lugnt ${distribution.easy} procent, mitten ${distribution.middle} procent, tröskel och över ${distribution.threshold} procent`}>
              <span style={{ flex: distribution.easy, backgroundColor: "var(--cat-easy)" }} />
              <span style={{ flex: distribution.middle, backgroundColor: "var(--ink-3)" }} />
              <span style={{ flex: distribution.threshold, backgroundColor: "var(--cat-threshold)" }} />
            </div>
            <div className="grid grid-cols-3 gap-2 text-sm">
              <div><div className="font-semibold text-[var(--foreground)]">{formatNumber(distribution.easy, distribution.easy < 10 ? 1 : 0)} %</div><div className="text-[var(--ink-2)]">Lugnt</div></div>
              <div><div className="font-semibold text-[var(--foreground)]">{formatNumber(distribution.middle, distribution.middle < 10 ? 1 : 0)} %</div><div className="text-[var(--ink-2)]">Mitten</div></div>
              <div><div className="font-semibold text-[var(--foreground)]">{formatNumber(distribution.threshold, distribution.threshold < 10 ? 1 : 0)} %</div><div className="text-[var(--ink-2)]">Tröskel och över</div></div>
            </div>
          </div>
          <HowCalculated summary="Veckorna och jämförelse mot modell">
          {/* Intensitetsfördelningen svarar på samma fråga som diagrammet
              ovan, fast ur pulszoner i stället för ur dina egna trösklar.
              Med en uppmätt zonuppsättning (lib/zone-sources.ts) räknas den
              mot laktattestets zoner; utan en finns bara Garmins zonhinkar. Den ligger nedfälld intill sin bättre informerade
              granne — inte som en andra sanning längre ner. */}
          <details className="rounded-lg border border-[var(--line)] bg-[var(--surface)]">
            <summary className="cursor-pointer p-4 text-sm text-[var(--ink-2)]">
              {labIntensityWeeks && labZoneSet
                ? `Samma fråga ur pulszonerna från ${labSourceName(labZoneSet).toLowerCase()}`
                : "Samma fråga ur Garmins pulszoner"}
            </summary>
            <div className="flex flex-col gap-3 border-t border-[var(--line)] p-4">
      <section className="flex flex-col gap-3">
        <div>
          <h3 className="display text-lg leading-tight font-semibold text-[var(--foreground)]">Intensitetsfördelning</h3>
          <p className="mt-1 max-w-3xl text-sm text-[var(--ink-2)]">
            Andel av veckans pulstid per zon, summerad över passets alla fragment.{" "}
            {labIntensityWeeks
              ? zoneSourceTotals.sessionsWithLab
              : sessionsWithZoneData}{" "}
            av {sessions.length} pass i perioden har zondata.
            Medeldistansträning handlar mindre om hur mycket och mer om fördelningen.
          </p>
        </div>

        <IntensityChart
          weeks={intensityWeeks}
          labWeeks={labIntensityWeeks}
          labSet={labIntensityWeeks ? labZoneSet : null}
          labCoverage={labCoverage}
          defaultModelId={
            activeBlock ? PHASE_INTENSITY_MODEL[activeBlock.phase] : undefined
          }
          profile={thresholdProfile}
          emptyLabel="Ingen pulszondata i perioden."
        />
      </section>

          </div>
        </details>
          </HowCalculated>
        </section>
      )}

      {/* ===== Vilopuls och puls vid distansfart (2026-12-05) =====
          Begärt som ett sammanvägt formindex; underkänt av dataverifieringen
          (lib/recovery-signals.ts). Det som bär visas var för sig. */}
      {(signals.restingHr.some((w) => w.value != null) || signals.easyHr.some((w) => w.value != null)) && (() => {
        const fmt = (v: number) => String(Math.round(v));
        const lastRest = [...signals.restingHr].reverse().find((w) => w.value != null);
        const lastEasy = [...signals.easyHr].reverse().find((w) => w.value != null);
        const hasHrv = signals.hrv.some((w) => w.value != null);
        const daily = (pts: typeof signals.restingHr, what: string, u: string) =>
          pts.map((w) => ({
            week: w.week,
            value: w.value,
            band: w.base ? { lo: w.base.q1, hi: w.base.q3 } : null,
            tip:
              w.value == null
                ? `v. ${formatDateShort(w.week)}: för få dygn`
                : `v. ${formatDateShort(w.week)}: ${what} ${fmt(w.value)} ${u}${w.base ? `, de åtta veckorna före ${fmt(w.base.q1)}–${fmt(w.base.q3)}` : ""}`,
          }));
        const signed = (v: number) => (Math.round(v) === 0 ? "±0" : `${v > 0 ? "+" : "−"}${Math.abs(Math.round(v))}`);
        return (
          <CollapsibleSection
            title="Vilopuls och puls vid distansfart"
            meta="var för sig, inte ett formmått"
            headline={
              <span className="text-sm text-[var(--ink-2)]">
                {lastRest?.value != null ? `Vilopuls ${fmt(lastRest.value)} senaste veckan` : "Vilopuls saknas"}
                {lastRest?.base ? ` (vanligt ${fmt(lastRest.base.q1)}–${fmt(lastRest.base.q3)})` : ""}
                {lastEasy?.value != null ? `. Puls vid distansfart ${signed(lastEasy.value)} slag mot det vanliga.` : "."}
              </span>
            }
          >
            <div className="flex flex-col gap-5">
              <div className="flex flex-col gap-1">
                <h3 className="text-sm font-semibold text-[var(--foreground)]">Vilopuls</h3>
                <p className="text-xs text-[var(--ink-3)]">
                  Slag per minut, veckans median ur klockan. Grått: mittenhälften av de åtta veckorna före.
                </p>
                <SignalChart weeks={daily(signals.restingHr, "vilopuls", "slag")} races={signals.races} ariaLabel="Vilopuls vecka för vecka" />
              </div>
              {hasHrv && (
                <div className="flex flex-col gap-1">
                  <h3 className="text-sm font-semibold text-[var(--foreground)]">HRV över natten</h3>
                  <p className="text-xs text-[var(--ink-3)]">
                    Millisekunder, veckans median. Säger i stort sett samma sak som vilopulsen, åt andra hållet.
                  </p>
                  <SignalChart weeks={daily(signals.hrv, "HRV", "ms")} races={signals.races} ariaLabel="HRV vecka för vecka" />
                </div>
              )}
              <div className="flex flex-col gap-1">
                <h3 className="text-sm font-semibold text-[var(--foreground)]">Puls vid distansfart</h3>
                <p className="text-xs text-[var(--ink-3)]">
                  Slag över eller under hennes vanliga puls vid samma fart, fyra veckor i taget. Streckat: som vanligt.
                  Grått: osäkerheten.
                </p>
                <SignalChart
                  weeks={signals.easyHr.map((w) => ({
                    week: w.week,
                    value: w.value,
                    band: w.value != null && w.margin != null ? { lo: w.value - w.margin, hi: w.value + w.margin } : null,
                    tip:
                      w.value == null
                        ? `v. ${formatDateShort(w.week)}: ${w.n} distanspass på fyra veckor, för få`
                        : `v. ${formatDateShort(w.week)}: ${signed(w.value)} slag (±${Math.round(w.margin ?? 0)}), ${w.n} pass`,
                  }))}
                  races={signals.races}
                  zeroLabel="som vanligt"
                  ariaLabel="Puls vid distansfart mot det vanliga, fyra veckor i taget"
                />
              </div>
              {signals.races.length > 0 && (
                <p className="text-xs text-[var(--ink-3)]">
                  <span aria-hidden>▼</span> tävling ({signals.races.length} i perioden). Håll eller tryck på en markering för resultatet.
                </p>
              )}
              <HowCalculated>
                <p>
                  Det här är inte ett formindex. Ett sammanvägt mått av puls, fart, vilopuls, HRV och känsla prövades mot
                  hennes lopp i december 2026 och följde dem inte: sambandet var 0,35, 0,07 och −0,03 en, två och tre
                  veckor före loppen, med bara nio lopp att jämföra mot. Loppen själva skiljer lika mycket på en vecka
                  som över en säsong.
                </p>
                <p>
                  Vilopulsen följer belastning, sömn och årstid. En vecka utanför det grå säger att något är annorlunda,
                  inte vad. Punkten ritas bara när minst fem av veckans sju dygn har ett värde.
                </p>
                <p>
                  Puls vid distansfart jämför distanspassen ute på minst 20 minuter med hennes egna pass de sex
                  månaderna före, vid samma fart med backar inräknade. Den syns tydligt efter uppehåll och sjukdom.
                  Skillnader på några få slag är brus. Punkten ritas bara med minst fyra pass på fyra veckor.
                </p>
                <p>Repfarten jämförs i Samma pass igen. Garmins känsla och dagboken är för glesa för en linje.</p>
              </HowCalculated>
            </div>
          </CollapsibleSection>
        );
      })()}

      {/* ===== Samma pass igen (2026-11-21) =====
          Ersätter formkurvan som formjämförelse. Se lib/same-session.ts för
          varför det inte är en trendlinje. */}
      {sameSessions.length > 0 && (
        /* Hela avsnittet fälls ihop (2026-11-21): åtta pass tar annars en
           skärm även med korten hopfällda. Perioden står i rubriken. */
        <CollapsibleSection
          title="Samma pass igen"
          meta={activeBlock ? activeBlock.name : `senaste ${weeks} veckorna`}
          headline={
            <span className="text-sm text-[var(--ink-2)]">
              {sameSessions.length} kvalitetspass {activeBlock ? `i ${activeBlock.name}` : `de senaste ${weeks} veckorna`}{" "}
              som hon kört förut med samma upplägg.
            </span>
          }
        >
        <div className="flex flex-col gap-2.5">
          <p className="text-sm text-[var(--ink-2)]">
            Varje pass jämförs del för del med förra gången. Byt period överst på sidan. Tryck på ett pass för att
            se jämförelsen.
          </p>
          {/* -mx-2: kortet ligger i ett kort, och tabellen behöver bredden
              för att Skillnad-kolumnen inte ska klippas vid 390 px. */}
          <div className="-mx-2 flex flex-col gap-2.5">
            {sameSessions.map((g) => (
              <SameSessionTable key={g.key} group={g} />
            ))}
          </div>
          <HowCalculated>
            <p>
              Två pass räknas som samma när klockan mätte samma upplägg — antal rep och replängd — eller när
              passen har samma namn. Fart och slutpuls är medianen för delens rep.
            </p>
            <p>
              Samma fart med lägre puls kan betyda att passet gick lättare, men det kan också bero på värme,
              underlag, sömn eller löpband mot ute. Har både fart och puls ändrats valde hon troligen en annan
              intensitet. Därför visas skillnaden utan färg och utan pilar.
            </p>
            <p>
              Utomhuspass räknas alltid. Löpband bara när farten är rättad efter hennes kommentar i Garmin,
              inomhusbana aldrig — där mäter klockan banvarven för kort.
            </p>
            <p>
              Ingen formkurva: prövat mot din data 2026-11-20 rörde sig pulsen knappt mellan passen,
              och skillnaden mellan perioder var mindre än skillnaden mellan enskilda pass.
            </p>
          </HowCalculated>
        </div>
        </CollapsibleSection>
      )}

      {/* Laktattesterna har en egen sida sedan 2026-11-29 (begärt): stegtest
          och laktat under pass, med formulär för nya tester. Här bara
          trösklarna i en rad och vägen dit. */}
      <Link
        href={`/laktat${scoped.role === "coach" ? `?athlete=${scopedUserId}` : ""}`}
        className="flex items-center justify-between gap-3 rounded-[14px] border border-[var(--line)] p-3.5 hover:bg-[var(--surface-raised)]"
      >
        <span className="flex flex-col">
          <span className="display text-xs font-semibold tracking-[0.06em] text-[var(--ink-3)] uppercase">Laktat</span>
          <span className="text-sm text-[var(--foreground)]">
            {labZoneSet && labZoneSet.lt1Hr != null && labZoneSet.lt2Hr != null
              ? `Trösklar vid puls ${labZoneSet.lt1Hr} och ${labZoneSet.lt2Hr}, testat ${formatDateShort(labZoneSet.validFrom)}.`
              : "Stegtester och laktat under pass."}
          </span>
        </span>
        <span aria-hidden className="text-[var(--ink-3)]">›</span>
      </Link>

      {/* Kontinuitet och syreupptag som två rutor (ny UX). */}
      <section className="flex flex-col gap-2.5">
        <Eyebrow>Kontinuitet och syreupptag</Eyebrow>
        <div className="grid grid-cols-2 gap-2.5">
          <div className="rounded-[14px] border border-[var(--line)] p-3.5">
            <div className="display text-xs font-semibold tracking-[0.06em] text-[var(--ink-3)] uppercase">Steg mot veckorna innan</div>
            <div className="display tabular text-[1.625rem] font-bold text-[var(--foreground)]">
              {loadRamp ? `${loadRamp.change >= 0 ? "+" : "−"}${Math.abs(Math.round(loadRamp.change * 100))} %` : "–"}
            </div>
            <div className="text-[0.8125rem] text-[var(--ink-3)]">belastning, senaste veckan</div>
          </div>
          <div className="rounded-[14px] border border-[var(--line)] p-3.5">
            <div className="display text-xs font-semibold tracking-[0.06em] text-[var(--ink-3)] uppercase">Syreupptag</div>
            <div className="display tabular text-[1.625rem] font-bold text-[var(--foreground)]">{vo2max ? Math.round(vo2max.current) : "–"}</div>
            <div className="text-[0.8125rem] text-[var(--ink-3)]">Garmins skattning, inte en mätning</div>
          </div>
        </div>
      </section>

      {/* ===== Utfallen: blir motorn större? ===== */}
      {/* Formkurvan (meter per hjärtslag) togs bort 2026-11-21: samma mått
          som pulsslag per meter, som underkänts (CLAUDE.md) — den mätte fart,
          inte form. Jämförelsen sker i stället i "Samma pass igen". */}
      {vo2max && (
        <CollapsibleSection
          title="Syreupptag"
          meta="Garmins skattning ur fart och puls, inte en mätning"
          headline={
            vo2max ? (
              <span className="text-sm text-[var(--ink-2)]">{vo2maxVerdict(vo2max).headline}</span>
            ) : undefined
          }
        >
          {vo2max && <Vo2maxCard trend={vo2max} />}

        </CollapsibleSection>
      )}

      {/* ===== Fråga 3: håller jag ihop? ===== */}
      <LoadStrip ramp={loadRamp} loadCv={loadCv} headline={loadHeadline} streaks={streaks}>
        {activeBlock && blockCompliance && (
          <ComplianceCard
            title={activeBlock.name}
            compliance={blockCompliance}
            dayTypeByDate={blockDayTypeByDate}
            easyParts={blockEasyParts}
          />
        )}
      </LoadStrip>



      {/* L5 (docs/tranarloopen.md): loopens utgång. Sidan slutar med nästa
          steg, inte med sista diagrammet — det är det som gör sidorna till en
          loop i stället för fyra hus. Datumet förifylls så det nya blocket
          börjar dagen efter det nuvarande slutar, i stället för att man
          landar på ett tomt formulär och får räkna själv. */}
      {/* "Skapa nästa block" låg här fram till 2026-11-21. Löparen skapar
          inte block — det gör tränaren under Block. */}
    </div>
  );
}
