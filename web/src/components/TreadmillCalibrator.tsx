"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { BeltCounter, MIN_TEST_SECONDS } from "@/components/BeltCounter";
import { buttonClass, fieldClass, primaryButtonClass } from "@/components/ui/controls";
import { CalibrationCurve } from "@/components/CalibrationCurve";
import {
  calibrationTargets,
  inferUnit,
  uncoveredTargets,
  type BeltUnit,
  fitCalibration,
  kmhFrom,
  kmhToPace,
  parseBeltSpeed,
  pointProblem,
  revolutionsFrom,
  revolutionsProblem,
  type CalibrationPoint,
} from "@/lib/treadmill";
import { createTreadmill, saveCalibration, saveLoadedCheck, uploadTreadmillPhoto } from "@/app/(app)/lopband/actions";
import { resizeImage } from "@/lib/resize-image";
import { PhotoPicker } from "@/components/BandPhoto";
import { CameraGuide } from "@/components/CameraGuide";

/* Mätningen av ett löpband, steg för steg (2026-11-28). Se lib/treadmill.ts
 * för räkningen och BeltCounter för själva varvräkningen.
 *
 * FASTA FARTER (2026-12-02): 10, 13, 16 och 20 km/h (6:00, 4:40, 3:45 och
 * 3:00 per km på ett min/km-band), se calibrationTargets i lib/treadmill.ts.
 * Stegtestet för laktat går 10–16 km/h och kvalitetspassen 15–20, så hela
 * spannet mäts. Förut mättes 15–20 km/h, och stegtestets lugna steg låg på
 * linjen förlängd utanför mätningen. Den långsammaste farten mäts minst
 * 45 sekunder: vid 10 km/h hinner bandet färre varv.
 *
 * Bandet visar antingen min/km eller km/h, och de jämna värdena skiljer
 * sig: 3:30/km är 17,14 km/h, men ett km/h-band ställs på 17,1. Därför
 * väljs vad bandet visar, och farterna är de jämna värdena i den enheten.
 * Går bandet inte upp i 3:00/km mäts dess högsta fart i stället.
 *
 * Fyra lägen:
 * - nytt band: namn och längd först, sedan farterna
 * - mät igen: samma band och längd, nya farter
 * - kontroll med löpare: en enda fart, 3:30/km, jämförd med linjen för tomt band
 * - lägg till farter: ett band mätt med de gamla farterna (15–20 km/h) får de
 *   som saknas, och de läggs ihop med de redan mätta i en ny kalibrering */

type Unit = BeltUnit;
type Method = "kamera" | "knack" | "egen" | "fart";

/** Farterna som ska mätas i ett läge. Sista farten byts mot bandets högsta
 * när bandet inte går upp i 3:00/km. */
function targetList(mode: Mode, unit: Unit, topText: string | null): number[] {
  if (mode.kind === "loaded") return [unit === "pace" ? 3600 / 210 : 17.1];
  if (mode.kind === "add") return uncoveredTargets(mode.existing, unit);
  const base = calibrationTargets(unit);
  if (topText == null) return base;
  return [...base.slice(0, -1), parseBeltSpeed(topText)?.kmh ?? NaN];
}

/** Testtiden för en fart: minst 45 s för den långsammaste. */
const secondsFor = (kmh: number, seconds: number) => (kmh < 11.5 ? Math.max(seconds, 45) : seconds);

/** Farten i båda enheterna, bandets egen först (2026-12-02, begärt):
 * "4:00/km (15,0 km/h)" eller "15,0 km/h (4:00/km)". */
function shown(kmh: number, unit: Unit): string {
  return unit === "pace" ? `${pace(kmh)}/km (${kmhLabel(kmh)} km/h)` : `${kmhLabel(kmh)} km/h (${pace(kmh)}/km)`;
}
/** Uppmätt fart i båda enheterna: "3:28/km (17,3 km/h)". */
const both = (kmh: number) => `${pace(kmh)}/km (${kmhLabel(kmh)} km/h)`;

export function pace(kmh: number): string {
  const s = Math.round(kmhToPace(kmh));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
export const kmhLabel = (kmh: number) => kmh.toFixed(1).replace(".", ",");

/** "Bandet går 2,4 % långsammare än det visar vid 4:00/km." */
export function deviationText(actual: number, set: number): string {
  const pct = (actual / set - 1) * 100;
  const at = `vid ${pace(set)}/km (${kmhLabel(set)} km/h)`;
  if (Math.abs(pct) < 0.5) return `Bandet går i stort sett rätt ${at}.`;
  return `Bandet går ${Math.abs(pct).toFixed(1).replace(".", ",")} % ${pct < 0 ? "långsammare" : "fortare"} än det visar ${at}.`;
}

type Mode =
  | { kind: "new" }
  | { kind: "again"; treadmillId: string; name: string; beltLengthCm: number }
  | { kind: "loaded"; calibrationId: string; name: string; beltLengthCm: number }
  | { kind: "add"; treadmillId: string; name: string; beltLengthCm: number; existing: CalibrationPoint[] };

/* Utkast i telefonen (2026-12-01): mätningarna sparas lokalt medan man
   mäter. En sida som legat öppen medan appen fått en ny version kan inte
   nå serverns spara-funktion — anropet misslyckades då tyst och tre mätta
   farter försvann. Nu ligger de kvar efter en omladdning och kan sparas
   igen. Utkastet tas bort när mätningen är sparad. */
type Draft = {
  name: string;
  lengthText: string;
  unit: Unit;
  topText: string | null;
  points: (CalibrationPoint | null)[];
  treadmillId: string | null;
};
function readDraft(key: string): Draft | null {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as Draft) : null;
  } catch {
    return null;
  }
}
const SAVE_FAILED = "Det gick inte att spara. Ladda om sidan och tryck Spara mätningen — farterna finns kvar.";

/* Ett utkast tas inte in av sig självt (2026-12-05, begärt: ett nytt band
   öppnades med namn och värden från ett tidigare band). Finns en osparad
   mätning med farter frågar vyn om den ska fortsätta eller börja om; ett
   utkast utan mätta farter kastas, och ett nytt band börjar då tomt. */
export function TreadmillCalibrator({ mode, onClose }: { mode: Mode; onClose: () => void }) {
  const draftKey = `lopband-matning:${
    mode.kind === "new" ? "nytt" : mode.kind === "again" ? mode.treadmillId : mode.kind === "add" ? `${mode.treadmillId}:lagg-till` : mode.calibrationId
  }`;
  const [found] = useState<{ draft: Draft; count: number } | null>(() => {
    const d = readDraft(draftKey);
    const count = d
      ? targetList(mode, d.unit, d.topText).filter((k) => d.points.some((p) => p != null && Math.abs(p.setKmh - k) < 0.05)).length
      : 0;
    if (d && count === 0) removeDraft(draftKey);
    return d && count > 0 ? { draft: d, count } : null;
  });
  const [choice, setChoice] = useState<"continue" | "fresh" | null>(found ? null : "fresh");

  if (found && choice == null) {
    const d = found.draft;
    return (
      <div className="flex flex-col gap-3 rounded-[14px] border border-[var(--line)] p-4">
        <h3 className="display text-lg font-semibold text-[var(--foreground)]">Osparad mätning</h3>
        <p className="text-sm text-[var(--ink-2)]">
          Det finns en mätning i telefonen som inte sparades
          {d.name.trim() ? `: ${d.name.trim()}` : ""}, {found.count} {found.count === 1 ? "fart mätt" : "farter mätta"}.
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={primaryButtonClass}
            onClick={() => {
              removeDraft(draftKey);
              setChoice("fresh");
            }}
          >
            {mode.kind === "new" ? "Mät ett nytt band" : "Börja om"}
          </button>
          <button type="button" className={buttonClass} onClick={() => setChoice("continue")}>
            Fortsätt den osparade
          </button>
        </div>
      </div>
    );
  }
  return (
    <CalibratorBody mode={mode} onClose={onClose} draftKey={draftKey} draft={choice === "continue" ? (found?.draft ?? null) : null} />
  );
}

function removeDraft(key: string) {
  try {
    window.localStorage.removeItem(key);
  } catch {}
}

function CalibratorBody({
  mode,
  onClose,
  draftKey,
  draft,
}: {
  mode: Mode;
  onClose: () => void;
  draftKey: string;
  draft: Draft | null;
}) {
  const [photo, setPhoto] = useState<File | null>(null);
  const photoUrl = useMemo(() => (photo ? URL.createObjectURL(photo) : null), [photo]);
  const router = useRouter();
  const [name, setName] = useState(draft?.name ?? (mode.kind === "new" ? "" : mode.name));
  const [lengthText, setLengthText] = useState(draft?.lengthText ?? (mode.kind === "new" ? "" : String(mode.beltLengthCm)));
  const length = Number(lengthText.replace(",", "."));
  const lengthOk = length >= 100 && length <= 1000;
  const single = mode.kind === "loaded";
  const [unit, setUnit] = useState<Unit>(draft?.unit ?? (mode.kind === "add" ? inferUnit(mode.existing) : "pace"));
  const [method, setMethod] = useState<Method>("kamera");
  // Känd fart (2026-12-05, begärt): bandets verkliga fart skrivs in direkt,
  // en ruta per fart, när den redan är känd.
  const [known, setKnown] = useState<string[]>([]);
  // Egna siffror (2026-12-01, begärt): varv och sekunder skrivs in för hand.
  const [ownRevs, setOwnRevs] = useState("");
  const [ownSecs, setOwnSecs] = useState("");
  const [topText, setTopText] = useState<string | null>(draft?.topText ?? null);
  const top = topText != null ? parseBeltSpeed(topText) : null;
  const targets = targetList(mode, unit, topText);
  // Utkastets farter läggs på sina farter; ett utkast från de gamla
  // farterna (15–20 km/h) passar inte och tas inte med.
  const [points, setPoints] = useState<(CalibrationPoint | null)[]>(() =>
    targetList(mode, draft?.unit ?? unit, draft?.topText ?? null).map(
      (k) => draft?.points.find((p) => p != null && Math.abs(p.setKmh - k) < 0.05) ?? null,
    ),
  );
  const [secondsText, setSecondsText] = useState(String(MIN_TEST_SECONDS));
  const seconds = Math.round(Number(secondsText.replace(",", ".")));
  const secondsOk = Number.isFinite(seconds) && seconds >= MIN_TEST_SECONDS && seconds <= 600;
  const [measuring, setMeasuring] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [treadmillId, setTreadmillId] = useState<string | null>(
    mode.kind === "again" || mode.kind === "add" ? mode.treadmillId : (draft?.treadmillId ?? null),
  );
  useEffect(() => {
    // Sparat: utkastet är borttaget och ska inte skrivas tillbaka av att
    // bandets id eller "Sparat" ändras efteråt (2026-12-02).
    if (saved) return;
    try {
      window.localStorage.setItem(draftKey, JSON.stringify({ name, lengthText, unit, topText, points, treadmillId } satisfies Draft));
    } catch {
      // Utan lagring fungerar mätningen ändå, bara utan utkast.
    }
  }, [draftKey, name, lengthText, unit, topText, points, treadmillId, saved]);
  const clearDraft = () => {
    try {
      window.localStorage.removeItem(draftKey);
    } catch {}
  };
  const [calibrationId, setCalibrationId] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const measured = points.filter((p): p is CalibrationPoint => p != null);
  // Lägg till farter: kurvan och linjen räknas på de gamla och de nya.
  const allPoints = mode.kind === "add" ? [...mode.existing, ...measured] : measured;
  const fit = fitCalibration(allPoints);
  // Ett nytt band sparas först (Spara bandet), sedan mäts farterna.
  const ready = lengthOk && secondsOk && (mode.kind !== "new" || treadmillId != null);
  const [bandMsg, setBandMsg] = useState<string | null>(null);

  function saveBand() {
    setError(null);
    start(async () => {
      let res: Awaited<ReturnType<typeof createTreadmill>>;
      try {
        res = await createTreadmill({ name, beltLengthCm: length });
      } catch {
        return setError("Det gick inte att spara bandet. Ladda om sidan och försök igen — det du fyllt i finns kvar.");
      }
      if (!res.ok) return setError(res.error);
      setTreadmillId(res.id);
      let msg = "Bandet är sparat. Mät farterna nu eller senare.";
      if (photo) {
        try {
          const blob = await resizeImage(photo);
          const fd = new FormData();
          fd.set("treadmill_id", res.id);
          fd.set("photo", new File([blob], "band.jpg", { type: "image/jpeg" }));
          const up = await uploadTreadmillPhoto(fd);
          if (!up.ok) msg = `Bandet är sparat, men inte bilden: ${up.error}`;
        } catch {
          msg = "Bandet är sparat, men bilden gick inte att läsa.";
        }
      }
      setBandMsg(msg);
      router.refresh();
    });
  }
  const locked = measured.length > 0; // enheten byts inte mitt i en mätning

  /* Sparar automatiskt: kontrollen med löpare direkt, kalibreringen när
     alla tre farterna är mätta, och på nytt när en fart mäts om. */
  function persist(next: (CalibrationPoint | null)[]) {
    const done = next.filter((p): p is CalibrationPoint => p != null);
    // Lägg till farter: sparas efter varje fart, ihop med de redan mätta.
    if (mode.kind === "add" ? done.length === 0 : done.length < targets.length) return;
    start(async () => {
      try {
        if (mode.kind === "loaded") {
          const res = await saveLoadedCheck({ calibrationId: mode.calibrationId, point: done[0] });
          if (!res.ok) return setError(res.error);
          clearDraft();
          router.refresh();
          onClose();
          return;
        }
        const res = await saveCalibration({
          treadmillId,
          calibrationId,
          // Alltid med för ett nytt band: finns bandet inte längre skapas det
          // av namn och längd (se saveCalibration).
          newBand: mode.kind === "new" ? { name, beltLengthCm: length } : null,
          beltLengthCm: length,
          points: mode.kind === "add" ? [...mode.existing, ...done] : done,
        });
        if (!res.ok) return setError(res.error);
        setTreadmillId(res.treadmillId);
        setCalibrationId(res.calibrationId);
        setSaved("Sparat.");
        clearDraft();
        router.refresh();
      } catch {
        setError(SAVE_FAILED);
      }
    });
  }

  /* Kameran och knackningen (helskärm, BeltCounter): efter en fart visas
     resultatet i samma vy och nästa fart står på tur, så att telefonen kan
     stå kvar. Är alla farter mätta stängs vyn och kurvan visas. */
  const [overlayMsg, setOverlayMsg] = useState<{ text: string; tone: "ok" | "again" } | null>(null);

  function finish(i: number, times: number[], m: "kamera" | "knack") {
    const problem = revolutionsProblem(times);
    const r = revolutionsFrom(times);
    const setKmh = targets[i];
    if (problem || !r) {
      setOverlayMsg({ text: `${problem ?? "Varven gick inte att räkna ut."} Mät ${shown(setKmh, unit)} igen.`, tone: "again" });
      return;
    }
    const res = addPoint(i, kmhFrom(length, r.period), r.revs, r.seconds, m, {
      used: r.used,
      rejected: r.rejected,
      jitterPct: Math.round(r.jitterPct * 10) / 10,
    });
    if (!res.ok) {
      setOverlayMsg({ text: res.msg, tone: "again" });
      return;
    }
    const after = targets.findIndex((_, j) => res.next[j] == null);
    const unsure = !r.reliable ? " Osäker mätning: få passager passade ihop, mät om den efteråt." : "";
    const done = `${shown(setKmh, unit)} klar: verklig fart ${both(kmhFrom(length, r.period))}, ${r.revs} varv.${unsure}`;
    if (after < 0) {
      // Allt mätt: tillbaka till listan och kurvan. En osäker fart syns där
      // med Mät om.
      setMeasuring(null);
      setOverlayMsg(null);
      return;
    }
    setMeasuring(after);
    setOverlayMsg({ text: `${done} Ställ bandet på nästa fart och tryck Starta.`, tone: r.reliable ? "ok" : "again" });
  }

  function addPoint(
    i: number,
    actual: number,
    revs: number,
    secs: number,
    m: CalibrationPoint["method"],
    quality: Pick<CalibrationPoint, "used" | "rejected" | "jitterPct"> = {},
  ): { ok: true; next: (CalibrationPoint | null)[] } | { ok: false; msg: string } {
    const setKmh = targets[i];
    const off = pointProblem(setKmh, actual);
    if (off) return { ok: false, msg: `${off} Mät ${shown(setKmh, unit)} igen.` };
    setError(null);
    const next = [...points];
    next[i] = { setKmh, actualKmh: actual, revs, seconds: secs, method: m, ...quality };
    setPoints(next);
    persist(next);
    return { ok: true, next };
  }

  /** Känd fart: alla ifyllda rutor på en gång, sparas som en mätning. */
  function applyKnown() {
    const next = [...points];
    let any = false;
    for (let i = 0; i < targets.length; i++) {
      const t = (known[i] ?? "").trim();
      if (!t) continue;
      const v = parseBeltSpeed(t);
      if (!v) return setError(`"${t}" går inte att läsa. Skriv till exempel 3:51 eller 15,6.`);
      const off = pointProblem(targets[i], v.kmh);
      if (off) return setError(`${off} Kontrollera farten för ${shown(targets[i], unit)}.`);
      next[i] = { setKmh: targets[i], actualKmh: v.kmh, revs: 0, seconds: 0, method: "fart" };
      any = true;
    }
    if (!any) return setError("Skriv minst en verklig fart.");
    setError(null);
    setKnown([]);
    setPoints(next);
    persist(next);
  }

  /** Egna siffror: varv och sekunder, till exempel med stoppur. */
  function addOwn(i: number) {
    const revs = Number(ownRevs.replace(",", "."));
    const secs = Number(ownSecs.replace(",", "."));
    if (!(revs >= 5) || !(secs > 0)) {
      setError("Skriv antal varv (minst 5) och hur många sekunder de tog.");
      return;
    }
    const res = addPoint(i, kmhFrom(length, secs / revs), revs, secs, "egen");
    if (!res.ok) return setError(res.msg);
    setMeasuring(null);
    setOwnRevs("");
    setOwnSecs("");
  }

  const nextIndex = targets.findIndex((_, i) => points[i] == null);

  return (
    <div className="flex flex-col gap-5 rounded-[14px] border border-[var(--line)] p-4">
      {mode.kind === "new" ? (
        <div className="flex flex-col gap-3">
          <h3 className="display text-lg font-semibold text-[var(--foreground)]">1. Bandet</h3>
          <label className="flex flex-col gap-1 text-sm">
            Namn
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Friidrottshuset, band 2" className={fieldClass} />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Bandets längd runt, i centimeter
            <input value={lengthText} onChange={(e) => setLengthText(e.target.value)} inputMode="decimal" placeholder="305" className={`${fieldClass} w-32`} />
          </label>
          <div className="flex flex-col gap-1.5 text-sm">
            Bild på bandet, så att det syns vilket band det är
            <div className="flex flex-wrap items-center gap-2">
              <PhotoPicker onPick={setPhoto} hasPhoto={photo != null} />
              {photoUrl && (
                // eslint-disable-next-line @next/next/no-img-element -- lokal förhandsvisning
                <img src={photoUrl} alt="Vald bild på bandet" className="h-16 w-24 rounded-md object-cover" />
              )}
            </div>
          </div>
          {treadmillId == null ? (
            <button
              type="button"
              className={`${primaryButtonClass} self-start`}
              disabled={pending || !name.trim() || !lengthOk}
              style={{ opacity: pending || !name.trim() || !lengthOk ? 0.4 : 1 }}
              onClick={saveBand}
            >
              {pending ? "Sparar…" : "Spara bandet"}
            </button>
          ) : (
            <p className="text-sm text-[var(--foreground)]">{bandMsg}</p>
          )}
          <CameraGuide />
          <details className="text-sm text-[var(--ink-2)]">
            <summary className="cursor-pointer">Så mäter du bandet</summary>
            <ol className="mt-2 flex list-decimal flex-col gap-1 pl-5">
              <li>Stäng av bandet och dra ut säkerhetsnyckeln.</li>
              <li>Gör ett tydligt kritstreck tvärs över bandet, och en tejpbit på ramen precis bredvid.</li>
              <li>Mät från strecket längs bandet och sätt ett nytt litet streck vid måttbandets slut. Dra bandet för hand och mät vidare därifrån.</li>
              <li>Fortsätt tills första strecket är tillbaka vid tejpen. Summan är bandets längd.</li>
              <li>Mät på centimetern. En centimeter fel ger ungefär en sekund fel per kilometer.</li>
            </ol>
          </details>
        </div>
      ) : (
        <div className="flex flex-col gap-1">
          <h3 className="display text-lg font-semibold text-[var(--foreground)]">
            {single ? `Kontroll med löpare · ${mode.name}` : mode.kind === "add" ? `Lägg till farter · ${mode.name}` : `Mät igen · ${mode.name}`}
          </h3>
          <p className="text-sm text-[var(--ink-2)]">
            {single
              ? "Löparen springer på bandet och någon annan mäter. En fart räcker: 3:30/km."
              : mode.kind === "add"
                ? `Bandet är mätt på ${mode.existing.map((p) => shown(p.setKmh, unit)).join(", ")}. Farterna nedan saknas och läggs ihop med dem. Varje fart sparas när den är mätt, så det går bra att mäta en i taget.`
                : `Bandets längd ${mode.beltLengthCm.toLocaleString("sv-SE")} cm.`}
          </p>
        </div>
      )}

      <div className="flex flex-col gap-3">
        <h3 className="display text-lg font-semibold text-[var(--foreground)]">{mode.kind === "new" ? "2. Farterna" : single ? "Farten" : "Farterna"}</h3>
        {!single && mode.kind !== "add" && (
          <p className="text-sm text-[var(--ink-2)]">
            {mode.kind === "new" ? "På tomt band. " : ""}Fyra fasta farter från 10 till 20 km/h (6:00 till 3:00 per km),
            så att kalibreringen stämmer både för laktattestets steg och för tröskel, intervaller och tävlingsfart. Den
            lugnaste farten mäts minst 45 sekunder.
          </p>
        )}

        {measuring == null && (
          <div className="flex flex-col gap-3">
            <Choice
              label="Bandet visar farten i"
              value={unit}
              disabled={locked}
              options={[
                { k: "pace", l: "min/km" },
                { k: "kmh", l: "km/h" },
              ]}
              onChange={(u) => setUnit(u as Unit)}
            />
            <Choice
              label="Räkna varven med"
              value={method}
              options={[
                { k: "kamera", l: "kameran" },
                { k: "knack", l: "knackningar" },
                { k: "egen", l: "egna siffror" },
                { k: "fart", l: "känd fart" },
              ]}
              onChange={(m) => setMethod(m as Method)}
            />
            {method === "fart" && (
              <p className="text-xs text-[var(--ink-3)]">
                Skriv bandets verkliga fart vid varje inställning, som min/km (3:51) eller km/h (15,6), och tryck Använd
                farterna.
              </p>
            )}
            {(method === "kamera" || method === "knack") && (
            <label className="flex flex-col gap-1 text-sm">
              Testtid per fart, sekunder
              <input value={secondsText} onChange={(e) => setSecondsText(e.target.value)} inputMode="numeric" className={`${fieldClass} w-24`} />
              <span className="text-xs text-[var(--ink-3)]">
                {secondsOk ? "Testet slutar och sparas av sig självt när tiden är ute." : `Minst ${MIN_TEST_SECONDS} sekunder.`}
              </span>
            </label>
            )}
            {mode.kind === "new" && treadmillId == null && (
              <p className="text-xs text-[var(--ink-3)]">Spara bandet först, så kan farterna mätas.</p>
            )}
          </div>
        )}

        <ol className="flex flex-col">
          {targets.map((k, i) => {
            const p = points[i];
            const last = !single && mode.kind !== "add" && i === targets.length - 1;
            const isTop = last && topText != null;
            const valid = Number.isFinite(k) && k >= 4;
            return (
              <li key={i} className="flex flex-col gap-2 border-t border-[var(--line)] py-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-col">
                    <span className="tabular font-semibold text-[var(--foreground)]">
                      {isTop ? "Bandets högsta fart" : `Bandet på ${shown(k, unit)}`}
                    </span>
                    {p ? (
                      <span className="tabular text-sm text-[var(--ink-2)]">
                        Verklig fart {both(p.actualKmh)}
                        {p.method === "fart" ? " · angiven" : ` · ${p.revs} varv på ${Math.round(p.seconds)} s`}
                        {p.rejected != null && p.rejected > 0 ? ` · ${p.rejected} passager bortsorterade` : ""}
                        {p.jitterPct != null ? ` · spridning ${String(p.jitterPct).replace(".", ",")} %` : ""}
                      </span>
                    ) : (
                      <span className="text-sm text-[var(--ink-3)]">Inte mätt</span>
                    )}
                    {p && p.used != null && (p.used < 10 || (p.rejected ?? 0) > 0.2 * (p.used + (p.rejected ?? 0)) || (p.jitterPct ?? 0) > 12) ? (
                      <span className="text-xs text-[var(--foreground)]">
                        Osäker mätning: få passager passade ihop. Mät om den här farten.
                      </span>
                    ) : null}
                  </div>
                  {measuring == null && method === "fart" && (
                    <input
                      value={known[i] ?? ""}
                      onChange={(e) => {
                        const next = [...known];
                        next[i] = e.target.value;
                        setKnown(next);
                      }}
                      placeholder={p ? "ny fart" : unit === "pace" ? "3:51" : "15,6"}
                      inputMode="decimal"
                      aria-label={`Verklig fart när bandet står på ${shown(k, unit)}`}
                      className={`${fieldClass} w-24`}
                      disabled={!ready || !valid}
                    />
                  )}
                  {measuring == null && method !== "fart" && (
                    <button
                      type="button"
                      className={i === nextIndex ? primaryButtonClass : buttonClass}
                      disabled={!ready || !valid}
                      style={{ opacity: ready && valid ? 1 : 0.4 }}
                      onClick={() => {
                        setError(null);
                        setMeasuring(i);
                      }}
                    >
                      {p ? "Mät om" : "Mät"}
                    </button>
                  )}
                </div>
                {isTop && measuring == null && (
                  <label className="flex flex-col gap-1 text-sm">
                    Vad bandet visar på högsta fart
                    <input
                      value={topText}
                      onChange={(e) => {
                        setTopText(e.target.value);
                        const next = [...points];
                        next[targets.length - 1] = null;
                        setPoints(next);
                      }}
                      placeholder={unit === "pace" ? "3:20" : "18,0"}
                      inputMode="decimal"
                      className={`${fieldClass} w-28`}
                    />
                  </label>
                )}
                {last && measuring == null && !p && (
                  <button
                    type="button"
                    className="self-start text-xs text-[var(--ink-2)] underline"
                    onClick={() => setTopText(topText == null ? "" : null)}
                  >
                    {topText == null ? "Bandet går inte upp i 3:00/km" : "Mät 3:00/km i stället"}
                  </button>
                )}
                {measuring === i && method === "egen" && (
                  <div className="flex flex-col gap-2">
                    <p className="text-sm text-[var(--ink-2)]">
                      Räkna hur många varv strecket går och ta tiden, till exempel med stoppur. Gärna 30 sekunder eller mer.
                    </p>
                    <div className="flex flex-wrap items-end gap-2">
                      <label className="flex flex-col gap-1 text-sm">
                        Varv
                        <input value={ownRevs} onChange={(e) => setOwnRevs(e.target.value)} inputMode="numeric" className={`${fieldClass} w-20`} />
                      </label>
                      <label className="flex flex-col gap-1 text-sm">
                        Sekunder
                        <input value={ownSecs} onChange={(e) => setOwnSecs(e.target.value)} inputMode="decimal" className={`${fieldClass} w-24`} />
                      </label>
                      <button type="button" className={primaryButtonClass} onClick={() => addOwn(i)}>
                        Lägg till
                      </button>
                      <button type="button" className={buttonClass} onClick={() => setMeasuring(null)}>
                        Avbryt
                      </button>
                    </div>
                  </div>
                )}

              </li>
            );
          })}
        </ol>
        {method === "fart" && measuring == null && (
          <button
            type="button"
            className={`${primaryButtonClass} self-start`}
            disabled={!ready || known.every((t) => !(t ?? "").trim())}
            style={{ opacity: ready && known.some((t) => (t ?? "").trim()) ? 1 : 0.4 }}
            onClick={applyKnown}
          >
            Använd farterna
          </button>
        )}
      </div>

      {measuring != null && (method === "kamera" || method === "knack") && (
        <BeltCounter
          method={method}
          seconds={secondsFor(targets[measuring], seconds)}
          title={
            !single && mode.kind !== "add" && measuring === targets.length - 1 && topText != null
              ? `Ställ bandet på högsta fart${top ? `, ${shown(top.kmh, unit)}` : ""}`
              : `Ställ bandet på ${shown(targets[measuring], unit)}`
          }
          step={single ? null : `Fart ${measuring + 1} av ${targets.length}`}
          message={overlayMsg}
          onDone={(t, m) => finish(measuring, t, m)}
          onClose={() => {
            setMeasuring(null);
            setOverlayMsg(null);
          }}
        />
      )}

      {!single && measuring == null && fit && allPoints.length >= 2 && (
        <div className="flex flex-col gap-2 text-sm text-[var(--ink-2)]">
          <p>{deviationText(fit.slope * 15 + fit.intercept, 15)}</p>
          <CalibrationCurve calibration={{ slope: fit.slope, intercept: fit.intercept, loadedFactor: null }} points={allPoints} />
          {fit.maxResidualKmh != null && fit.maxResidualKmh > 0.15 && (
            <p className="text-xs text-[var(--ink-3)]">
              En fart ligger {kmhLabel(fit.maxResidualKmh)} km/h från linjen genom de andra. Mät den gärna om.
            </p>
          )}
        </div>
      )}

      {draft && draft.points.some((p) => p != null) && !saved && (
        <p className="text-xs text-[var(--ink-3)]">
          Fortsätter den osparade mätningen: {measured.length} av {targets.length} farter mätta.
        </p>
      )}
      {error && (
        <p role="alert" className="rounded-[10px] border border-[var(--foreground)] px-3 py-2 text-sm font-semibold text-[var(--foreground)]">
          {error}
        </p>
      )}
      {!saved && !pending && measuring == null && (mode.kind === "add" ? measured.length > 0 : measured.length === targets.length) && (
        <button type="button" className={`${primaryButtonClass} self-start`} onClick={() => persist(points)}>
          Spara mätningen
        </button>
      )}
      {pending && <p className="text-sm text-[var(--ink-2)]">Sparar…</p>}
      {saved && !pending && <p className="text-sm text-[var(--foreground)]">{saved}</p>}
      {/* "Klar" bara när mätningen är sparad (2026-12-02): förut stod det Klar
          så fort bandet fanns, och tre mätta farter som inte gått att spara
          stängdes bort utan att någon märkte det. */}
      {measuring == null && (
        <button
          type="button"
          className={saved ? primaryButtonClass : buttonClass}
          onClick={() => {
            if (!saved && measured.length > 0 && !window.confirm("Mätningen är inte sparad. Stänga ändå? Farterna finns kvar i telefonen tills du mäter igen.")) return;
            onClose();
          }}
        >
          {saved ? "Klar" : measured.length > 0 ? "Stäng utan att spara" : treadmillId ? "Stäng" : "Avbryt"}
        </button>
      )}
    </div>
  );
}

function Choice({
  label,
  value,
  options,
  onChange,
  disabled = false,
}: {
  label: string;
  value: string;
  options: { k: string; l: string }[];
  onChange: (k: string) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-[var(--ink-2)]">{label}</span>
      {options.map((o) => (
        <button
          key={o.k}
          type="button"
          aria-pressed={value === o.k}
          disabled={disabled && value !== o.k}
          onClick={() => onChange(o.k)}
          className={`rounded-full border px-3 py-1 ${value === o.k ? "border-[var(--foreground)] font-semibold text-[var(--foreground)]" : "border-[var(--line)] text-[var(--ink-2)]"} disabled:opacity-40`}
        >
          {o.l}
        </button>
      ))}
    </div>
  );
}
