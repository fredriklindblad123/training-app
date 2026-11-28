"""
Vercel Python-funktion (FastAPI/ASGI) för multi-user Garmin-synk.

Endpoints:
  POST /api/garmin/login  - ansluter ett Garmin-konto till en app-användare.
  POST /api/garmin/sync   - synkar aktiviteter, antingen för en specifik
                             användare (on-demand: "Synka nu", inloggning)
                             eller för alla anslutna användare.
  GET  /api/garmin/sync   - samma som ovan för alla anslutna användare.
                             Finns för att Vercels cron anropar med GET.

Skyddas av två separata mekanismer (miljövariabler):
  INTERNAL_API_SECRET - delas bara med vår egen Next.js-server (server
                         actions), så att ingen utomstående kan trigga
                         inloggning/synk åt en godtycklig user_id.
  CRON_SECRET          - Vercel skickar automatiskt "Authorization: Bearer
                         <CRON_SECRET>" på schemalagda anrop, se vercel.json.

Bygger vidare på samma Garmin-integration som scripts/sync_garmin.py
(garminconnect/garth) - se docs/garmin-api.md för bakgrund och kända
begränsningar hos det inofficiella biblioteket.

  POST /api/diary/parse   - tolkar löparens dagbok (PDF, FIG:s mall) till en
                             post per datum. Skriver ingenting: jämförelsen
                             mot det som finns och skrivningen sker i
                             Next-appen (lib/diary-import.ts), så att löparen
                             ser förhandsvisningen innan något ändras.
                             Tolkningen ligger i _diary_pdf.py (understreck: Vercel gör
                             annars filen till en egen funktion).
"""

import os
import re
from datetime import date, datetime, timedelta, timezone
from typing import Optional

import requests
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from garminconnect import Garmin, GarminConnectAuthenticationError

try:  # Vercel kör filen som modul i api/, lokalt körs den från web/
    from _diary_pdf import parse_diary_pdf
except ImportError:  # pragma: no cover
    from api._diary_pdf import parse_diary_pdf

app = FastAPI()

SUPABASE_URL = os.environ["SUPABASE_URL"]
SERVICE_KEY = os.environ["SUPABASE_SERVICE_ROLE_KEY"]
INTERNAL_SECRET = os.environ.get("INTERNAL_API_SECRET")
CRON_SECRET = os.environ.get("CRON_SECRET")

SYNC_DAYS = 7  # hur långt bakåt en vanlig synk (cron/upprepad "Synka nu") tittar
FIRST_SYNC_DAYS = 365  # hur långt bakåt den allra första synken för en användare tittar

# Sömn hämtas en dag per API-anrop, till skillnad från aktiviteter som kommer
# i ett svep. Fönstret hålls därför kort — 365 anrop skulle ta minuter och
# nästan säkert trigga Garmins rate-limiting (se docs/garmin-api.md).
SLEEP_SYNC_DAYS = 7
FIRST_SLEEP_SYNC_DAYS = 30

# Automatiska synkar (vid inloggning) hoppas över om användaren redan
# synkades nyligen. Utan detta skulle en tränare med fyra adepter dra igång
# fem Garmin-sessioner vid VARJE inloggning — och garth/garminconnect är ett
# inofficiellt bibliotek mot ett API som rate-limitar (se docs/garmin-api.md).
# Manuell "Synka nu" skickar inget intervall och stryps därför aldrig: då har
# användaren uttryckligen bett om färsk data och ska få den.
AUTO_SYNC_MIN_INTERVAL_MINUTES = 15

# Varvdata kostar ett Garmin-anrop per pass. Taket skyddar mot att den första
# synken för en användare (ett helt år bakåt) drar hundratals anrop och både
# spränger Vercels femminutersgräns och triggar rate-limiting. Historik hämtas
# i stället med scripts/backfill_activity_splits.py.
SPLITS_PER_SYNC = 10

# Samma resonemang som SPLITS_PER_SYNC — self-evaluation (Känsla/Upplevd
# ansträngning) kostar också ett Garmin-anrop per pass. Historik hämtas i
# stället med scripts/backfill_garmin_feel_rpe.py.
EVALUATIONS_PER_SYNC = 10

# Pulskurva + klockans zongränser kostar två Garmin-anrop per pass. Samma
# resonemang som ovan; historik hämtas med scripts/backfill_hr_streams.py.
HR_STREAMS_PER_SYNC = 10
HR_STREAM_MAX_CHART_POINTS = 100000

# Aktivt eller vila per varv — se _classify_laps. Uppmätt 2026-10-06 mot
# passnamnen ("8x2min" ska ge åtta rep) på 123 tröskel- och intervallpass.
#
# Den gamla regeln (aktivt om minst 55 % av passets snabbaste varv) sattes
# för stående eller gående vila, ca 0,8 m/s. Joggvila ligger på 2,5–2,8 m/s,
# över 55 % av en tröskelrep, och märktes aktiv: "8x2min" med 90 s joggvila
# blev 15 aktiva varv och nyckelpassen såg en rak 5,75 km. 66 % rätt antal rep.
#
# Ett varv är vila om det är minst 15 % långsammare än BÅDA sina grannar
# (vilan ligger mellan två rep), eller långsammare än hälften av passets
# typiska snabba fart (gång och stillastående, även när två vilovarv ligger i
# rad). 72 % rätt, och båda de rapporterade passen exakt. Typisk snabb fart är
# 90:e percentilen, inte maxfarten — ett varv med trasig GPS-sträcka (ett
# verkligt pass hade 42 949 672 m) gjorde annars hela passet till vila.
# Resten av missarna är nästan alla banrep där GPS:en mätt 100 m som 13 m.
REST_SLOWER_THAN_NEIGHBOURS = 0.85
REST_BELOW_TYPICAL_FAST = 0.5
# Varv kortare än så är felryckningar; de jämförs aldrig som grannar.
NEIGHBOUR_MIN_SECONDS = 10

# Kortare varv än så är nästan alltid en felryckning på klockan.
MIN_LAP_SECONDS = 5

# Varvstruktur som belägg för tröskel (2026-11-13). Appen (lib/sessions.ts)
# gör om Garmins tröskel till distans när inget styrker den — Alices lugna
# distanspass får ofta TEMPO. Ett autonamnat pass i ett enda stycke med vila
# mellan repen (Alice 2026-11-12: 2000/1500/1000/500 m med 90 s vila) blev
# därför distans. Regeln, uppmätt mot all löpdata: minst 2 INRE vilovarv
# (aktivt varv på båda sidor, 20–300 s) och rep på minst 60 s i median. Utan
# 60 s-villkoret träffas stegringar efter distans (median 18–47 s); med det
# 0 av 31 pass Alice själv kallat distans. Varven skiljer inte tröskel från
# intervall, så regeln låser bara en tröskel Garmin redan satt — den
# uppgraderar aldrig ett pass Garmin kallat lugnt.
REP_REST_MIN_SECONDS = 20
REP_REST_MAX_SECONDS = 300
REP_MIN_INNER_RESTS = 2
REP_MIN_MEDIAN_SECONDS = 60

# Bara dessa sporter ska sparas — allt annat (båt, golf, promenad, ...) som
# Garmin råkar synka ska ignoreras helt, aldrig nå activities-tabellen.
# Utförskidåkning är medvetet uteslutet — bara längdskidåkning räknas.
# Substr-matchning genomgående (inte exakt jämförelse) eftersom Garmin har
# suffix-varianter, t.ex. "cross_country_skiing_ws".
_ALLOWED_SUBSTRINGS = (
    "running",
    "strength",
    "cycling",
    "biking",
    "swim",
    "cross_country_skiing",
    "skate_skiing",
  "cardio",
"rowing",
"hiit",
"elliptical",
"stair",
"hiking",

)


def _is_allowed_activity(a: dict) -> bool:
    type_key = ((a.get("activityType") or {}).get("typeKey") or "").lower()
    return any(s in type_key for s in _ALLOWED_SUBSTRINGS)


def _sb_headers() -> dict:
    return {
        "apikey": SERVICE_KEY,
        "Authorization": f"Bearer {SERVICE_KEY}",
        "Content-Type": "application/json",
    }


def _sb_upsert(table: str, rows: list[dict], on_conflict: str) -> None:
    resp = requests.post(
        f"{SUPABASE_URL}/rest/v1/{table}",
        headers={**_sb_headers(), "Prefer": "resolution=merge-duplicates,return=minimal"},
        params={"on_conflict": on_conflict},
        json=rows,
        timeout=30,
    )
    resp.raise_for_status()


def _sb_patch(table: str, row_id: str, fields: dict) -> None:
    """Ren UPDATE av en befintlig rad, till skillnad från _sb_upsert.

    En POST-upsert med bara ett fåtal kolumner (t.ex. id + garmin_feel +
    garmin_rpe) ser ut som en INSERT för Postgres innan ON CONFLICT hinner
    slå till, så saknade NOT NULL-kolumner (user_id m.fl.) stoppar hela
    satsen även när raden redan finns — verifierat mot skarp data
    2026-08-12. PATCH har inget sådant problem.
    """
    resp = requests.patch(
        f"{SUPABASE_URL}/rest/v1/{table}",
        headers={**_sb_headers(), "Prefer": "return=minimal"},
        params={"id": f"eq.{row_id}"},
        json=fields,
        timeout=30,
    )
    resp.raise_for_status()


def _sb_select(table: str, select: str, params: dict) -> list[dict]:
    resp = requests.get(
        f"{SUPABASE_URL}/rest/v1/{table}",
        headers=_sb_headers(),
        params={"select": select, **params},
        timeout=30,
    )
    resp.raise_for_status()
    return resp.json()


def _mark_connection(
    user_id: str, status: str, error: Optional[str], synced: bool = False
) -> None:
    payload = {"user_id": user_id, "status": status, "last_error": error}
    if synced:
        payload["last_synced_at"] = datetime.now(timezone.utc).isoformat()
    _sb_upsert("garmin_connections", [payload], "user_id")


def _to_iso_utc(garmin_gmt: Optional[str]) -> Optional[str]:
    if not garmin_gmt:
        return None
    return garmin_gmt.replace(" ", "T") + "Z"


def _map_garmin_feel(direct_workout_feel: Optional[int]) -> Optional[int]:
    """Garmins directWorkoutFeel (0/25/50/75/100 = Mycket svag..Mycket stark)
    till samma 1-5-skala appen redan använder på andra hållknappsrader.
    Verifierat mot skarp data 2026-08-12 (se migration 20260812100000)."""
    if direct_workout_feel is None:
        return None
    return max(1, min(5, round(direct_workout_feel / 25) + 1))


def _map_garmin_rpe(direct_workout_rpe: Optional[int]) -> Optional[int]:
    """Garmins directWorkoutRpe (0-100 i steg om 10, Borg-liknande) till 0-10."""
    if direct_workout_rpe is None:
        return None
    return max(0, min(10, round(direct_workout_rpe / 10)))


def _pace_seconds_per_km(speed_m_per_s: Optional[float]) -> Optional[float]:
    """Konvertera m/s (Garmins averageSpeed/avgGradeAdjustedSpeed) till sek/km."""
    if not speed_m_per_s:
        return None
    return 1000 / speed_m_per_s


def _map_activity(a: dict, user_id: str) -> dict:
    avg_speed = a.get("averageSpeed")
    return {
        "user_id": user_id,
        "source": "garmin",
        "external_id": str(a.get("activityId")),
        "activity_type": (a.get("activityType") or {}).get("typeKey"),
        "name": a.get("activityName"),
        "start_time": _to_iso_utc(a.get("startTimeGMT")),
        "duration_seconds": a.get("duration"),
        "distance_meters": a.get("distance"),
        "avg_pace_seconds_per_km": _pace_seconds_per_km(avg_speed),
        "avg_hr": round(a["averageHR"]) if a.get("averageHR") is not None else None,
        "max_hr": round(a["maxHR"]) if a.get("maxHR") is not None else None,
        "hr_zone_1_seconds": a.get("hrTimeInZone_1"),
        "hr_zone_2_seconds": a.get("hrTimeInZone_2"),
        "hr_zone_3_seconds": a.get("hrTimeInZone_3"),
        "hr_zone_4_seconds": a.get("hrTimeInZone_4"),
        "hr_zone_5_seconds": a.get("hrTimeInZone_5"),
        "aerobic_training_effect": a.get("aerobicTrainingEffect"),
        "anaerobic_training_effect": a.get("anaerobicTrainingEffect"),
        "training_effect_label": a.get("trainingEffectLabel"),
        "training_load": a.get("activityTrainingLoad"),
        "vo2max": a.get("vO2MaxValue"),
        "avg_cadence": a.get("averageRunningCadenceInStepsPerMinute"),
        "avg_stride_length": a.get("avgStrideLength"),
        "elevation_gain": a.get("elevationGain"),
        "elevation_loss": a.get("elevationLoss"),
        "calories": a.get("calories"),
        "location_name": a.get("locationName"),
        "start_lat": a.get("startLatitude"),
        "start_lng": a.get("startLongitude"),
        # P0.3 (docs/insikter-roadmap.md): fält som redan fanns i raw_data
        # men aldrig mappats till egna kolumner. Se även
        # scripts/backfill_activity_fields.py för retroaktiv ifyllning.
        "avg_power": a.get("avgPower"),
        "norm_power": a.get("normPower"),
        "avg_ground_contact_time": a.get("avgGroundContactTime"),
        "avg_vertical_oscillation": a.get("avgVerticalOscillation"),
        "avg_vertical_ratio": a.get("avgVerticalRatio"),
        "avg_gap_seconds_per_km": _pace_seconds_per_km(a.get("avgGradeAdjustedSpeed")),
        "fastest_1k_seconds": a.get("fastestSplit_1000"),
        # Garmins differenceBodyBattery är slut minus start, alltså negativ när
        # passet kostat energi (−11 = batteriet föll 11). Kolumnen heter drain
        # och ska därför vara ett positivt tapp, annars ritas ett större tapp
        # som ett lägre värde i varje diagram som rör fältet.
        "body_battery_drain": (
            -round(a["differenceBodyBattery"])
            if a.get("differenceBodyBattery") is not None
            else None
        ),
        "moderate_intensity_minutes": (
            round(a["moderateIntensityMinutes"])
            if a.get("moderateIntensityMinutes") is not None
            else None
        ),
        "vigorous_intensity_minutes": (
            round(a["vigorousIntensityMinutes"])
            if a.get("vigorousIntensityMinutes") is not None
            else None
        ),
        "raw_data": a,
    }


def _map_sleep(day: str, sleep: dict, user_id: str) -> Optional[dict]:
    """Plocka ut dagens sömn/återhämtning ur Garmins dailySleepData-svar.

    Returnerar None för dagar utan mätning (klockan inte använd), så vi
    slipper skriva tomma rader.
    """
    dto = sleep.get("dailySleepDTO") or {}
    if not dto.get("sleepTimeSeconds"):
        return None

    scores = dto.get("sleepScores") or {}
    overall = scores.get("overall") or {}

    return {
        "user_id": user_id,
        "metric_date": dto.get("calendarDate") or day,
        "sleep_seconds": dto.get("sleepTimeSeconds"),
        "deep_sleep_seconds": dto.get("deepSleepSeconds"),
        "light_sleep_seconds": dto.get("lightSleepSeconds"),
        "rem_sleep_seconds": dto.get("remSleepSeconds"),
        "awake_seconds": dto.get("awakeSleepSeconds"),
        "nap_seconds": dto.get("napTimeSeconds"),
        "sleep_score": overall.get("value"),
        "resting_hr": sleep.get("restingHeartRate"),
        "hrv_overnight_avg": sleep.get("avgOvernightHrv"),
        "avg_respiration": dto.get("averageRespirationValue"),
        "avg_sleep_stress": dto.get("avgSleepStress"),
        "raw_data": dto,
    }


def _sync_sleep(client: Garmin, user_id: str, days: int) -> int:
    """Hämta sömn/återhämtning dag för dag och spara i daily_metrics.

    Garmins sömn-endpoint tar en dag per anrop, så fönstret hålls kort
    (se SLEEP_SYNC_DAYS) — ett helt år skulle bli 365 anrop och nästan
    säkert trigga rate-limiting. Fel på enskilda dagar hoppas över: sömn är
    sekundärt mot aktiviteterna och ska inte kunna få hela synken att fallera.
    """
    rows = []
    for offset in range(days + 1):
        day = (date.today() - timedelta(days=offset)).isoformat()
        try:
            sleep = client.get_sleep_data(day)
        except Exception:
            continue
        if not sleep:
            continue
        row = _map_sleep(day, sleep, user_id)
        if row:
            rows.append(row)

    if rows:
        _sb_upsert("daily_metrics", rows, "user_id,metric_date")
    return len(rows)


def _classify_laps(laps: list[dict]) -> list[str]:
    """Aktivt eller vila per varv, utifrån farten mot grannvarven.

    Reserv när Garmin inte märkt varven ett och ett (_garmin_lap_kinds).
    Varvdatans intensityType duger inte — det är "INTERVAL" för samtliga varv,
    även vilovarven. Regeln och mätningen bakom den står vid
    REST_SLOWER_THAN_NEIGHBOURS. Speglar scripts/backfill_activity_splits.py;
    håll dem i synk.
    """
    speeds = []
    for lap in laps:
        dur = lap.get("duration") or 0
        dist = lap.get("distance") or 0
        speeds.append(dist / dur if dur > 0 else 0.0)

    real = [i for i, lap in enumerate(laps) if (lap.get("duration") or 0) >= NEIGHBOUR_MIN_SECONDS]
    if not real:
        return ["active"] * len(laps)
    ordered = sorted(speeds[i] for i in real)
    typical_fast = ordered[int(0.9 * (len(ordered) - 1))]
    if typical_fast <= 0:
        return ["active"] * len(laps)

    kinds = []
    for i, s in enumerate(speeds):
        if s < typical_fast * REST_BELOW_TYPICAL_FAST:
            kinds.append("rest")
            continue
        if i not in real:
            kinds.append("active")
            continue
        pos = real.index(i)
        neighbours = [speeds[real[j]] for j in (pos - 1, pos + 1) if 0 <= j < len(real)]
        if neighbours and s <= REST_SLOWER_THAN_NEIGHBOURS * min(neighbours):
            kinds.append("rest")
        else:
            kinds.append("active")
    return kinds


# Garmins egen märkning per varv, ur endpointen typedsplits (samma som
# kolumnen "Typ" i Garmin Connect). Används före fartregeln när den finns.
# Uppmätt 2026-10-06: märkningen per varv finns i 30 av Alices kvalitetspass
# och stämmer med passnamnet i ungefär 21 av 23 som går att kontrollera. I de
# övriga passen täcker en enda INTERVAL_ACTIVE alla varv, vila inräknad
# (lapIndexes 1–30), och säger då ingenting — där tar fartregeln över.
GARMIN_ACTIVE_TYPES = {"INTERVAL_ACTIVE"}
GARMIN_LAP_TYPES = {"INTERVAL_ACTIVE", "INTERVAL_RECOVERY", "INTERVAL_REST", "INTERVAL_WARMUP", "INTERVAL_COOLDOWN"}


def _garmin_lap_kinds(typed: dict, laps: list[dict]) -> Optional[list[str]]:
    """Aktivt eller vila per varv ur Garmins typed splits, eller None.

    None när Garmin inte märkt varje varv för sig — då gäller fartregeln.
    Uppvärmning, nerjogg och vila blir "rest": de är inte repetitioner.
    """
    marked = [s for s in (typed or {}).get("splits") or [] if s.get("type") in GARMIN_LAP_TYPES]
    if not marked or any(len(s.get("lapIndexes") or []) != 1 for s in marked):
        return None
    type_by_lap = {s["lapIndexes"][0]: s["type"] for s in marked}
    if any(lap.get("lapIndex") not in type_by_lap for lap in laps):
        return None
    return ["active" if type_by_lap[lap["lapIndex"]] in GARMIN_ACTIVE_TYPES else "rest" for lap in laps]


def _has_rep_structure(laps: list[dict], kinds: list[str]) -> bool:
    """Arbete med vila enligt regeln vid REP_MIN_INNER_RESTS."""
    rests = [
        i for i in range(1, len(laps) - 1)
        if kinds[i] == "rest" and kinds[i - 1] == "active" and kinds[i + 1] == "active"
        and REP_REST_MIN_SECONDS <= (laps[i].get("duration") or 0) <= REP_REST_MAX_SECONDS
    ]
    if len(rests) < REP_MIN_INNER_RESTS:
        return False
    reps = sorted({j for i in rests for j in (i - 1, i + 1)})
    durations = sorted(laps[j].get("duration") or 0 for j in reps)
    n = len(durations)
    median = durations[n // 2] if n % 2 else (durations[n // 2 - 1] + durations[n // 2]) / 2
    return median >= REP_MIN_MEDIAN_SECONDS


def _sync_splits(client: Garmin, user_id: str, activities: list[dict]) -> int:
    """Hämta varvdata för nya pass med fler än ett varv.

    Ett Garmin-anrop per pass, så antalet begränsas hårt: en vanlig dag har
    ett strukturerat pass, medan den allra första synken för en användare
    hämtar ett helt år och skulle kunna ge hundratals anrop — det spränger
    både Vercels femminutersgräns och Garmins rate-limiting. Historik hämtas
    därför med scripts/backfill_activity_splits.py, som kan köras lokalt i
    lugn takt.

    Fel sväljs per pass: varvdata är sekundärt mot aktiviteterna och ska
    aldrig kunna fälla hela synken.
    """
    candidates = [
        a for a in activities
        if (a.get("lapCount") or 0) > 1 and a.get("activityId") is not None
    ]
    if not candidates:
        return 0

    # Nyast först — hinner taket ta slut är det de senaste passen som betyder
    # mest, och resten fångas av backfill-skriptet.
    candidates.sort(key=lambda a: a.get("startTimeGMT") or "", reverse=True)
    candidates = candidates[:SPLITS_PER_SYNC]

    # activity_splits pekar på activities.id, men upserten ovan returnerar
    # inga id:n (return=minimal). De måste därför läsas tillbaka via
    # external_id, som är Garmins activityId.
    external_ids = [str(a["activityId"]) for a in candidates]
    rows = _sb_select(
        "activities",
        "id,external_id,category,category_source",
        {"user_id": f"eq.{user_id}", "external_id": f"in.({','.join(external_ids)})"},
    )
    id_by_external = {r["external_id"]: r["id"] for r in rows}
    row_by_id = {r["id"]: r for r in rows}
    if not id_by_external:
        return 0

    # Hoppa över pass som redan har varv, så upprepade synkar inte gör om
    # jobbet mot Garmin.
    existing = {
        r["activity_id"]
        for r in _sb_select(
            "activity_splits",
            "activity_id",
            {"activity_id": f"in.({','.join(id_by_external.values())})"},
        )
    }

    written = 0
    for activity in candidates:
        activity_id = id_by_external.get(str(activity["activityId"]))
        if not activity_id or activity_id in existing:
            continue
        try:
            data = client.get_activity_splits(activity["activityId"])
        except Exception:
            continue

        laps = [
            lap for lap in ((data or {}).get("lapDTOs") or [])
            if (lap.get("duration") or 0) >= MIN_LAP_SECONDS
        ]
        if not laps:
            continue

        try:
            typed = client.connectapi(f"/activity-service/activity/{activity['activityId']}/typedsplits")
        except Exception:
            typed = None
        kinds = _garmin_lap_kinds(typed, laps) or _classify_laps(laps)
        _sb_upsert(
            "activity_splits",
            [
                {
                    "activity_id": activity_id,
                    "split_index": i,
                    "split_type": kind,
                    "distance_meters": lap.get("distance"),
                    "duration_seconds": lap.get("duration"),
                    "avg_pace_seconds_per_km": _pace_seconds_per_km(lap.get("averageSpeed")),
                    "avg_gap_seconds_per_km": _pace_seconds_per_km(lap.get("avgGradeAdjustedSpeed")),
                    "avg_hr": round(lap["averageHR"]) if lap.get("averageHR") is not None else None,
                    "max_hr": round(lap["maxHR"]) if lap.get("maxHR") is not None else None,
                    "avg_cadence": lap.get("averageRunCadence"),
                    "avg_power": lap.get("averagePower"),
                    "elevation_gain": lap.get("elevationGain"),
                    "start_time": lap.get("startTimeGMT"),
                }
                for i, (lap, kind) in enumerate(zip(laps, kinds))
            ],
            "activity_id,split_index",
        )
        written += 1

        # Garmins tröskel med tydliga rep och vila låses, så att appen inte
        # gör om passet till distans (se REP_MIN_INNER_RESTS). Samma lås som
        # när någon väljer kategori på passet; "återställ till auto" finns kvar.
        row = row_by_id.get(activity_id) or {}
        if (
            row.get("category") == "threshold"
            and row.get("category_source") == "auto"
            and _has_rep_structure(laps, kinds)
        ):
            try:
                _sb_patch("activities", activity_id, {"category_source": "manual"})
            except Exception:
                pass

    return written


# --- Löpbandsfart ur löparens egen kommentar (2026-11-21) -------------------
#
# På löpband mäter klockan farten med handledsrörelsen, och den blir fel:
# Alices 30-sekundersrep 2026-11-21 stod på 4:27–5:35/km när bandet gick i
# 3:10–3:05. Hon skriver därför farten i passets beskrivning i Garmin-appen,
# en rad per repgrupp: "30sekundrarna: 3.10-3.05", "3minutrarna: 3.34-3.31".
# Första farten gäller första repet i gruppen, den andra det sista, och
# repen däremellan får en jämn stegring.
#
# Distansen räknas om ur tiden: distans = tid / fart. Bara aktiva varv vars
# längd stämmer med gruppens replängd (±10 %, minst 3 s) rättas; vila,
# uppvärmning och nerjogg behåller klockans värden. Passets totala distans
# blir summan av varven. Steget är idempotent — det räknar från tid och
# kommentar, aldrig från tidigare rättade värden — så det kan köras vid
# varje synk, också när kommentaren skrivs först efter passet.
# Löparens fartkommentar på ett löpbandspass, rad för rad. Replängd och fart
# känns igen var för sig och paras i den ordning de står, så att båda
# skrivsätten fungerar (2026-11-27):
#   "30sek: 3.10" / "3min 3.40-3.35"        (längd först, 21/11)
#   "4.02 på 8minutraren" / "4.00-3.55 på 4minutrarna"   (fart först, 26/11)
# Den första versionen krävde längd följd av fart. På 26/11 parade den därför
# 8-minutersrepet med raden under (4-minutersrepens fart) och missade
# 4-minutersrepen helt.
#
# Replängden kan också vara en distans (2026-11-29): "3.35 på 1km",
# "3.30-3.20 på 500m". Den räknas om till tid med farten (500 m i 3:30/km är
# 105 s), och varven paras sedan på tid som förut — klockans distans på
# bandet är ju just det som är fel. Utan det föll 28/11 tillbaka på
# handledsfarten: 4:50/km på rep som gick i 3:20–3:35.
REP_LENGTH = re.compile(r"(\d+(?:[.,]\d+)?)\s*(sek|s\b|sekund|min|minut|km|meter|m\b)\w*", re.IGNORECASE)
PACE_VALUE = re.compile(
    r"(?<![\d.,:])(\d{1,2})[.:,](\d{2})(?![\d])(?:\s*[-–]\s*(\d{1,2})[.:,](\d{2}))?"
)
TREADMILL_TYPES = {"treadmill_running"}


def _parse_pace_notes(description: Optional[str]) -> list[tuple[int, int, int]]:
    """[(replängd i s, första repets fart, sista repets fart)], fart i s/km."""
    out = []
    for line in re.split(r"[\n;]+", description or ""):
        # (värde, "s") för tid i sekunder, (värde, "m") för distans i meter.
        lengths: list[tuple[float, str]] = []
        for m in REP_LENGTH.finditer(line):
            v = float(m.group(1).replace(",", "."))
            unit = m.group(2).lower()
            if unit.startswith("s"):
                lengths.append((v, "s"))
            elif unit.startswith("mi"):
                lengths.append((v * 60, "s"))
            elif unit == "km":
                lengths.append((v * 1000, "m"))
            else:
                lengths.append((v, "m"))
        paces = []
        for m in PACE_VALUE.finditer(line):
            first = int(m.group(1)) * 60 + int(m.group(2))
            last = int(m.group(3)) * 60 + int(m.group(4)) if m.group(3) else first
            # Rimlighetsspärr: 2:30–9:00/km. Allt annat är troligen inte en fart.
            if 150 <= first <= 540 and 150 <= last <= 540:
                paces.append((first, last))
        # Lika många längder som farter: para i ordning. En längd och flera
        # farter (eller tvärtom) är tvetydigt — då tas bara första paret.
        pairs = zip(lengths, paces) if len(lengths) == len(paces) else zip(lengths[:1], paces[:1])
        for (v, kind), (first, last) in pairs:
            rep = v if kind == "s" else v / 1000 * (first + last) / 2
            if rep >= 5:
                out.append((int(round(rep)), first, last))
    return out


def _treadmill_calibration(user_id: str, day: Optional[str] = None) -> Optional[tuple[float, float, float]]:
    """(slope, intercept, faktor med löpare) för passets band, eller None.

    Bandet som valts på dagens planerade pass gäller först (2026-11-29,
    migrationen 20261129140000_planned_treadmill.sql), annars löparens eget
    band.

    Fartkommentaren är vad BANDET visade. Har löparen ett mätt band
    (/lopband, web/src/lib/treadmill.ts) räknas den om till verklig fart:
    verklig km/h = (slope * visad km/h + intercept) * faktor. Utan mätt band,
    eller före migrationen 20261128140000_treadmills.sql, används bandets fart
    som förut."""
    try:
        band = None
        if day:
            try:
                planned = _sb_select(
                    "planned_workouts", "treadmill_id",
                    {"user_id": f"eq.{user_id}", "scheduled_date": f"eq.{day}", "treadmill_id": "not.is.null"},
                )
                band = (planned or [{}])[0].get("treadmill_id")
            except Exception:
                band = None  # kolumnen saknas före migrationen
        if not band:
            prof = _sb_select("profiles", "treadmill_id", {"id": f"eq.{user_id}"})
            band = (prof or [{}])[0].get("treadmill_id")
        if not band:
            return None
        cal = _sb_select(
            "treadmill_calibrations", "slope,intercept,loaded_factor",
            {"treadmill_id": f"eq.{band}", "order": "created_at.desc", "limit": "1"},
        )
    except Exception:
        return None
    if not cal:
        return None
    c = cal[0]
    return float(c["slope"]), float(c["intercept"]), float(c.get("loaded_factor") or 1)


def _true_pace(pace: float, cal: Optional[tuple[float, float, float]]) -> float:
    """Bandets visade fart (s/km) som verklig fart (s/km)."""
    if not cal:
        return pace
    slope, intercept, factor = cal
    kmh = (slope * (3600 / pace) + intercept) * factor
    return 3600 / kmh if kmh > 0 else pace


def _apply_treadmill_pace_notes(user_id: str, activities: list[dict]) -> int:
    """Rättar löpbandspassens varv och distans efter löparens angivna fart."""
    targets = [
        a for a in activities
        if ((a.get("activityType") or {}).get("typeKey") in TREADMILL_TYPES)
        and _parse_pace_notes(a.get("description"))
        and a.get("activityId") is not None
    ]
    fixed = 0
    for a in targets:
        rows = _sb_select(
            "activities", "id",
            {"user_id": f"eq.{user_id}", "external_id": f"eq.{a['activityId']}"},
        )
        if not rows:
            continue
        activity_id = rows[0]["id"]
        laps = _sb_select(
            "activity_splits",
            "split_index,split_type,distance_meters,duration_seconds",
            {"activity_id": f"eq.{activity_id}", "order": "split_index"},
        )
        if not laps:
            continue
        cal = _treadmill_calibration(user_id, (a.get("startTimeLocal") or "")[:10] or None)
        new_distance: dict[int, float] = {}
        for rep, first, last in _parse_pace_notes(a.get("description")):
            tol = max(3, 0.1 * rep)
            group = [
                l for l in laps
                if l.get("split_type") == "active"
                and l.get("duration_seconds") is not None
                and abs(float(l["duration_seconds"]) - rep) <= tol
            ]
            for i, lap in enumerate(group):
                pace = first if len(group) == 1 else first + (last - first) * i / (len(group) - 1)
                pace = _true_pace(pace, cal)
                new_distance[lap["split_index"]] = float(lap["duration_seconds"]) / pace * 1000
        if not new_distance:
            continue
        for lap in laps:
            if lap["split_index"] not in new_distance:
                continue
            d = new_distance[lap["split_index"]]
            requests.patch(
                f"{SUPABASE_URL}/rest/v1/activity_splits",
                headers={**_sb_headers(), "Prefer": "return=minimal"},
                params={"activity_id": f"eq.{activity_id}", "split_index": f"eq.{lap['split_index']}"},
                json={
                    "distance_meters": round(d, 1),
                    "avg_pace_seconds_per_km": round(float(lap["duration_seconds"]) / d * 1000, 1),
                },
                timeout=30,
            ).raise_for_status()
        total = sum(new_distance.get(l["split_index"], float(l.get("distance_meters") or 0)) for l in laps)
        duration = float(a.get("duration") or 0)
        _sb_patch("activities", activity_id, {
            "distance_meters": round(total, 1),
            "avg_pace_seconds_per_km": round(duration / total * 1000, 1) if total > 0 and duration > 0 else None,
        })
        fixed += 1
    return fixed


def _parse_hr_stream(details: dict) -> Optional[tuple[list[int], list[int]]]:
    """(sekunder från start, puls) ur get_activity_details. Samma tolkning som
    scripts/backfill_hr_streams.py — håll dem i synk."""
    descriptors = details.get("metricDescriptors") or []
    idx = {d.get("key"): d.get("metricsIndex") for d in descriptors}
    ts_i, hr_i = idx.get("directTimestamp"), idx.get("directHeartRate")
    if ts_i is None or hr_i is None:
        return None
    offsets: list[int] = []
    hr: list[int] = []
    start: Optional[float] = None
    last: Optional[int] = None
    for row in details.get("activityDetailMetrics") or []:
        metrics = (row or {}).get("metrics") or []
        if len(metrics) <= max(ts_i, hr_i):
            continue
        ts, bpm = metrics[ts_i], metrics[hr_i]
        if ts is None:
            continue
        # Från passets start, inte första pulsvärdet: varvens tidsfönster
        # (compute_split_hr) räknas från aktivitetens start_time.
        if start is None:
            start = ts
        if bpm is None or bpm <= 0:
            continue
        offset = int(round((ts - start) / 1000))
        if last is not None and offset <= last:
            continue
        offsets.append(offset)
        hr.append(int(round(bpm)))
        last = offset
    return (offsets, hr) if len(hr) >= 2 else None


def _parse_zone_bounds(zones: object) -> Optional[list[int]]:
    if not isinstance(zones, list) or len(zones) != 5:
        return None
    try:
        return [int(z["zoneLowBoundary"]) for z in sorted(zones, key=lambda z: z["zoneNumber"])]
    except (KeyError, TypeError, ValueError):
        return None


def _sync_hr_streams(client: Garmin, user_id: str, activities: list[dict]) -> int:
    """Pulskurva och klockans zongränser för nya pass med puls.

    Kurvan räknas mot uppmätta zoner (hr_zone_sets) av en trigger i databasen
    (compute_lab_zones), så appen kan visa klockans och labbets zontid sida
    vid sida. Fel sväljs per pass, precis som för varvdata.
    """
    candidates = [
        a for a in activities
        if (a.get("averageHR") or 0) > 0 and a.get("activityId") is not None
    ]
    if not candidates:
        return 0
    candidates.sort(key=lambda a: a.get("startTimeGMT") or "", reverse=True)

    external_ids = [str(a["activityId"]) for a in candidates]
    rows = _sb_select(
        "activities",
        "id,external_id",
        {"user_id": f"eq.{user_id}", "external_id": f"in.({','.join(external_ids)})"},
    )
    id_by_external = {r["external_id"]: r["id"] for r in rows}
    if not id_by_external:
        return 0
    existing = {
        r["activity_id"]
        for r in _sb_select(
            "activity_hr_streams",
            "activity_id",
            {"activity_id": f"in.({','.join(id_by_external.values())})"},
        )
    }

    written = 0
    for activity in candidates:
        if written >= HR_STREAMS_PER_SYNC:
            break
        activity_id = id_by_external.get(str(activity["activityId"]))
        if not activity_id or activity_id in existing:
            continue
        try:
            details = client.get_activity_details(
                activity["activityId"], maxchart=HR_STREAM_MAX_CHART_POINTS, maxpoly=0
            )
            bounds = _parse_zone_bounds(client.get_activity_hr_in_timezones(activity["activityId"]))
        except Exception:
            continue
        stream = _parse_hr_stream(details or {})
        if stream is None:
            continue
        if bounds is not None:
            _sb_patch("activities", activity_id, {"hr_zone_bounds": bounds})
        _sb_upsert(
            "activity_hr_streams",
            [{"activity_id": activity_id, "user_id": user_id, "offsets": stream[0], "hr": stream[1]}],
            "activity_id",
        )
        written += 1

    return written


def _sync_evaluations(client: Garmin, user_id: str, activities: list[dict]) -> int:
    """Hämta Alices egen "Känsla"/"Upplevd ansträngning"-skattning per pass
    (Garmin Connect-appens "Utvärdering", inte klockans egna beräkningar).

    Ersätter den dagliga incheckningen (diary_entries.feeling/rpe, se
    migration 20260812100000_garmin_feel_rpe.sql) som källa till subjektiv
    känsla/ansträngning — incheckningen fylldes i för sällan för att ge
    meningsfull data, medan den här skattningen redan görs i Garmin-appen
    efter varje pass.

    Samma anropstak och mönster som _sync_splits: ett Garmin-anrop per pass,
    nyast först, historik hämtas separat med
    scripts/backfill_garmin_feel_rpe.py.
    """
    candidates = [a for a in activities if a.get("activityId") is not None]
    if not candidates:
        return 0

    candidates.sort(key=lambda a: a.get("startTimeGMT") or "", reverse=True)
    candidates = candidates[:EVALUATIONS_PER_SYNC]

    external_ids = [str(a["activityId"]) for a in candidates]
    rows = _sb_select(
        "activities",
        "id,external_id,garmin_feel,garmin_rpe",
        {"user_id": f"eq.{user_id}", "external_id": f"in.({','.join(external_ids)})"},
    )
    by_external = {r["external_id"]: r for r in rows}

    written = 0
    for activity in candidates:
        row = by_external.get(str(activity["activityId"]))
        # Redan ifyllt (eller aktivitetsraden saknas av annan anledning) —
        # hoppa över så upprepade synkar inte gör om jobbet mot Garmin.
        if not row or row.get("garmin_feel") is not None or row.get("garmin_rpe") is not None:
            continue
        try:
            evaluation = client.get_activity_evaluation(activity["activityId"])
        except Exception:
            continue

        summary = (evaluation or {}).get("summaryDTO") or {}
        feel = _map_garmin_feel(summary.get("directWorkoutFeel"))
        rpe = _map_garmin_rpe(summary.get("directWorkoutRpe"))
        if feel is None and rpe is None:
            continue

        _sb_patch("activities", row["id"], {"garmin_feel": feel, "garmin_rpe": rpe})
        written += 1

    return written


def _minutes_since(iso_timestamp: str) -> Optional[float]:
    """Minuter sedan `iso_timestamp`, eller None om det inte gick att tolka.

    None betyder "vet inte" och ska alltid leda till att synken KÖRS — att
    hoppa över på grund av ett oläsbart tidsstämpelvärde vore att tyst sluta
    synka.
    """
    try:
        parsed = datetime.fromisoformat(iso_timestamp.replace("Z", "+00:00"))
    except (ValueError, AttributeError):
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return (datetime.now(timezone.utc) - parsed).total_seconds() / 60


def _sync_one_user(user_id: str, min_interval_minutes: Optional[int] = None) -> dict:
    # Anslutningsraden läses FÖRST, före token:en, så att en strypt synk kan
    # returnera utan att ens konstruera en Garmin-klient.
    connection_rows = _sb_select(
        "garmin_connections", "last_synced_at", {"user_id": f"eq.{user_id}"}
    )
    last_synced_at = connection_rows[0].get("last_synced_at") if connection_rows else None

    if min_interval_minutes and last_synced_at:
        age = _minutes_since(last_synced_at)
        if age is not None and age < min_interval_minutes:
            return {
                "user_id": user_id,
                "ok": True,
                "skipped": True,
                "reason": f"synkad för {int(age)} min sedan",
            }

    token_rows = _sb_select("garmin_tokens", "token", {"user_id": f"eq.{user_id}"})
    if not token_rows:
        return {"user_id": user_id, "ok": False, "error": "ingen sparad Garmin-anslutning"}

    client = Garmin()
    try:
        client.garth.loads(token_rows[0]["token"])
    except Exception as e:  # trasig/korrupt token
        _mark_connection(user_id, "needs_reauth", f"kunde inte läsa sparad session: {e}")
        return {"user_id": user_id, "ok": False, "error": "needs_reauth"}

    # Första synken för en användare (ingen last_synced_at än) hämtar ett helt
    # år bakåt istället för det korta dagliga fönstret, så historiken kommer
    # med direkt efter att man anslutit sitt Garmin-konto.
    is_first_sync = not last_synced_at
    days = FIRST_SYNC_DAYS if is_first_sync else SYNC_DAYS

    start = date.today() - timedelta(days=days)
    try:
        activities = client.get_activities_by_date(start.isoformat(), date.today().isoformat())
    except GarminConnectAuthenticationError as e:
        _mark_connection(user_id, "needs_reauth", str(e))
        return {"user_id": user_id, "ok": False, "error": "needs_reauth"}
    except Exception as e:
        _mark_connection(user_id, "error", str(e))
        return {"user_id": user_id, "ok": False, "error": str(e)}

    activities = [a for a in activities if _is_allowed_activity(a)]

    if activities:
        _sb_upsert(
            "activities",
            [_map_activity(a, user_id) for a in activities],
            "user_id,source,external_id",
        )

    # Varvdata efter att aktiviteterna sparats — den behöver deras databas-id.
    try:
        split_count = _sync_splits(client, user_id, activities)
    except Exception:
        # Varvdata är sekundärt och får aldrig fälla synken.
        split_count = 0

    # Löpbandsfart ur kommentaren — efter varven, som den rättar.
    try:
        _apply_treadmill_pace_notes(user_id, activities)
    except Exception:
        pass

    # Pulskurva mot uppmätta zoner, samma resonemang.
    try:
        hr_stream_count = _sync_hr_streams(client, user_id, activities)
    except Exception:
        hr_stream_count = 0

    # Känsla/ansträngning, samma resonemang — sekundärt mot aktiviteterna.
    try:
        evaluation_count = _sync_evaluations(client, user_id, activities)
    except Exception:
        evaluation_count = 0

    sleep_days = FIRST_SLEEP_SYNC_DAYS if is_first_sync else SLEEP_SYNC_DAYS
    sleep_count = _sync_sleep(client, user_id, sleep_days)

    # Spara ev. förnyad token (garth roterar refresh-token vid användning).
    _sb_upsert("garmin_tokens", [{"user_id": user_id, "token": client.garth.dumps()}], "user_id")
    _mark_connection(user_id, "connected", None, synced=True)
    return {
        "user_id": user_id,
        "ok": True,
        "count": len(activities),
        "sleep_days": sleep_count,
        "split_activities": split_count,
        "evaluated_activities": evaluation_count,
        "hr_stream_activities": hr_stream_count,
    }


# --- IFK-urtavlan (watchface/) ---------------------------------------------
# Klockan har ingen inloggning. Den skickar en personlig nyckel, och bara en
# SHA-256-hash av nyckeln finns i watch_tokens. Svaret är medvetet litet —
# urtavlans bakgrundsprocess har några kilobyte minne — och innehåller bara
# dagens planerade pass för nyckelns användare.

_WATCH_LABELS = {
    "easy": "Distans",
    "long_run": "Långpass",
    "threshold": "Tröskel",
    "interval": "Intervaller",
    "race": "Tävling",
    "strength": "Styrka",
    "cross_training": "Alternativ träning",
    "test": "Test",
    "hurdles": "Häck",
    "rest": "Vila",
}
_WATCH_TEXT_MAX = 48


def _watch_text(rows: list[dict]) -> str:
    """"Tröskel 6x3min + Styrka", eller "Vila"/"Inget planerat"."""
    work = [r for r in rows if r.get("workout_type") != "rest"]
    if not rows:
        return "Inget planerat"
    if not work:
        return "Vila"
    parts = []
    for r in work:
        label = _WATCH_LABELS.get(r.get("workout_type") or "", "Pass")
        title = (r.get("title") or "").strip()
        parts.append(title if title else label)
    text = " + ".join(parts)
    return text if len(text) <= _WATCH_TEXT_MAX else text[: _WATCH_TEXT_MAX - 3] + "..."


@app.get("/api/watch/today")
async def watch_today(request: Request):
    import hashlib
    from zoneinfo import ZoneInfo

    token = request.query_params.get("token") or ""
    if len(token) < 20:
        return JSONResponse({"error": "unauthorized"}, status_code=401)
    token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
    rows = _sb_select("watch_tokens", "id,user_id", {"token_hash": f"eq.{token_hash}"})
    if not rows:
        return JSONResponse({"error": "unauthorized"}, status_code=401)
    user_id = rows[0]["user_id"]

    today = datetime.now(ZoneInfo("Europe/Stockholm")).date().isoformat()
    planned = _sb_select(
        "planned_workouts",
        "workout_type,title,slot",
        {"user_id": f"eq.{user_id}", "scheduled_date": f"eq.{today}", "order": "slot.asc"},
    )

    # Senast använd: syns i appen, så man ser att klockan faktiskt hämtar.
    requests.patch(
        f"{SUPABASE_URL}/rest/v1/watch_tokens",
        headers=_sb_headers(),
        params={"id": f"eq.{rows[0]['id']}"},
        json={"last_used_at": datetime.now(timezone.utc).isoformat()},
        timeout=10,
    )

    return JSONResponse(
        {"date": today, "text": _watch_text(planned)},
        headers={"cache-control": "no-store"},
    )


@app.get("/api/garmin/health")
def health():
    return {"ok": True}


@app.post("/api/diary/parse")
async def diary_parse(request: Request):
    """Tar emot {pdf_base64, today: YYYY-MM-DD} från vår egen Next-server."""
    if not INTERNAL_SECRET or request.headers.get("x-internal-secret") != INTERNAL_SECRET:
        return JSONResponse({"error": "unauthorized"}, status_code=401)
    import base64

    body = await request.json()
    try:
        data = base64.b64decode(body["pdf_base64"])
        today = date.fromisoformat(body["today"])
    except Exception:
        return JSONResponse({"error": "pdf_base64 och today krävs"}, status_code=400)
    try:
        days = parse_diary_pdf(data, today)
    except Exception as e:
        return JSONResponse({"error": f"Kunde inte läsa PDF:en: {e}"}, status_code=422)
    return JSONResponse({"days": days})


@app.post("/api/garmin/login")
async def garmin_login(request: Request):
    if not INTERNAL_SECRET or request.headers.get("x-internal-secret") != INTERNAL_SECRET:
        return JSONResponse({"error": "unauthorized"}, status_code=401)

    body = await request.json()
    user_id = body.get("user_id")
    email = body.get("email")
    password = body.get("password")
    if not user_id or not email or not password:
        return JSONResponse({"error": "user_id, email och password krävs"}, status_code=400)

    try:
        client = Garmin(email, password)
        client.login()
    except GarminConnectAuthenticationError as e:
        return JSONResponse({"error": f"Garmin-inloggning misslyckades: {e}"}, status_code=401)
    except Exception as e:
        return JSONResponse({"error": f"Oväntat fel vid Garmin-inloggning: {e}"}, status_code=502)

    _sb_upsert("garmin_tokens", [{"user_id": user_id, "token": client.garth.dumps()}], "user_id")
    _mark_connection(user_id, "connected", None)

    return JSONResponse({"ok": True})


def _sync_all_connected(min_interval: Optional[int] = None) -> dict:
    connections = _sb_select("garmin_connections", "user_id", {"status": "eq.connected"})
    return {"ok": True, "results": [_sync_one_user(c["user_id"], min_interval) for c in connections]}


@app.get("/api/garmin/sync")
async def garmin_sync_cron(request: Request):
    """Schemalagd synk.

    Egen GET-route, för att Vercels cron-jobb anropar sin path med **GET** —
    inte POST. Fram till 2026-08-27 fanns bara POST-varianten nedan, vilket
    betyder att det dagliga cron-jobbet i vercel.json aldrig har kört: det fick
    405 Method Not Allowed varje natt, tyst, eftersom ingen läser cron-loggarna.
    Symptomet var att last_synced_at bara rörde sig när någon tryckte "Synka
    nu" — aldrig 05:00 UTC.

    Bara cron-hemligheten duger här. En GET utan body kan inte peka ut en
    enskild användare, så den här vägen gör alltid "alla anslutna" — och
    därför ska den inte gå att nå med INTERNAL_API_SECRET, som är till för
    riktade anrop från vår egen Next-server.
    """
    if not CRON_SECRET or request.headers.get("authorization", "") != f"Bearer {CRON_SECRET}":
        return JSONResponse({"error": "unauthorized"}, status_code=401)
    return JSONResponse(_sync_all_connected())


@app.post("/api/garmin/sync")
async def garmin_sync(request: Request):
    auth_header = request.headers.get("authorization", "")
    is_cron = bool(CRON_SECRET) and auth_header == f"Bearer {CRON_SECRET}"
    is_internal = bool(INTERNAL_SECRET) and request.headers.get("x-internal-secret") == INTERNAL_SECRET

    if not is_cron and not is_internal:
        return JSONResponse({"error": "unauthorized"}, status_code=401)

    body: dict = {}
    try:
        body = await request.json()
    except Exception:
        pass
    user_id = body.get("user_id")

    # Sätts av automatiska synkar (inloggning) för att hoppa över användare som
    # nyss synkades; utelämnas av "Synka nu" och av cron, som alltid ska köra.
    # Klampas till ett dygn så en felskickad parameter aldrig kan stänga av
    # synken permanent.
    raw_interval = body.get("min_interval_minutes")
    try:
        min_interval = min(int(raw_interval), 1440) if raw_interval is not None else None
    except (TypeError, ValueError):
        min_interval = None

    if user_id:
        return JSONResponse(_sync_one_user(user_id, min_interval))

    if not is_cron:
        return JSONResponse({"error": "user_id krävs utanför schemalagd synk"}, status_code=400)

    return JSONResponse(_sync_all_connected(min_interval))


