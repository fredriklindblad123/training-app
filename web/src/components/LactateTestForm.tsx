"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { buttonClass, fieldClass, primaryButtonClass, textareaClass } from "@/components/ui/controls";
import { ANALYZERS, STEP_PROTOCOL, SURFACE_LABELS } from "@/lib/lactate-tests";
import { parseBeltSpeed, setKmhFor, type Calibration } from "@/lib/treadmill";
import { saveLactateTest, type SampleInput } from "@/app/(app)/laktat/actions";
import { SUGGESTION_METHOD, suggestThresholds } from "@/lib/lactate-thresholds";

/* Formuläret för ett nytt laktattest (2026-11-29).
 *
 * Byggt för att fyllas i efteråt, från anteckningar eller testprotokoll —
 * inte vid banans kant. Bara laktatet krävs per rad; fart och puls gör
 * värdet användbart, och tomma rader hoppas över.
 *
 * Farten skrivs som min/km ("4:00") eller km/h ("15,0"), samma tolkning som
 * löpbandsmätningen. Det är verklig fart (2026-12-01); är bandet mätt
 * räknas den om till verklig fart när testet sparas. */

type Kind = "steg" | "pass";
type Surface = "lopband" | "bana_ute" | "bana_inne" | "vag";
type Row = { label: string; speed: string; hr: string; mmol: string; rpe: string; target?: string | null; planned?: string };

const kmhTxt = (k: number) => k.toFixed(1).replace(".", ",");
const paceTxt = (k: number) => {
  const s = Math.round(3600 / k);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
/** Den andra enheten för det som skrivits: "10,7" → "5:36/km", "4:00" → "15,0 km/h". */
function otherUnit(input: string): string | null {
  const v = input.trim() ? parseBeltSpeed(input) : null;
  if (!v) return null;
  return v.unit === "kmh" ? `${paceTxt(v.kmh)}/km` : `${kmhTxt(v.kmh)} km/h`;
}

/** Klocktiden för ett stick, minuter som "4:00" eller "4:30". */
const clock = (min: number) => `${Math.floor(min)}:${String(Math.round((min % 1) * 60)).padStart(2, "0")}`;

/** När sticken tas: i slutet av varje steg, räknat från start (2026-12-15,
 * begärt — det ska framgå hur lång tid det är mellan mätningarna). */
function stickLine(stepMin: number | null, steps: number): string | null {
  if (!stepMin || !Number.isFinite(stepMin) || stepMin <= 0) return null;
  const n = Math.max(1, steps);
  const times = Array.from({ length: Math.min(n, 3) }, (_, i) => clock((i + 1) * stepMin));
  return `Tid är när sticket tas: i vila före start och sedan i slutet av varje steg, ${times.join(", ")}${n > 3 ? ` … ${clock(n * stepMin)}` : ""}. Stegen går i ett, utan paus.`;
}

const emptyRow = (label = ""): Row => ({ label, speed: "", hr: "", mmol: "", rpe: "" });

/** Stegen förifyllda efter upplägget från Aktivitus test (STEP_PROTOCOL):
 * 10, 11, 12 … km/h. Fart som inte körs lämnas utan laktat och hoppas över. */
function stegRows(): Row[] {
  const p = STEP_PROTOCOL;
  return [
    emptyRow("Vila"),
    ...Array.from({ length: p.steps }, (_, i) => ({
      ...emptyRow(`Steg ${i + 1}`),
      speed: (p.startKmh + i * p.incrementKmh).toFixed(1).replace(".", ","),
    })),
  ];
}
function passRows(): Row[] {
  return [emptyRow("Efter rep 1"), emptyRow(""), emptyRow("")];
}

const num = (s: string): number | null => {
  const t = s.trim().replace(",", ".");
  if (t === "") return null;
  const v = Number(t);
  return Number.isFinite(v) ? v : NaN;
};

export function LactateTestForm({
  athlete,
  initialKind,
  initialDate,
  initialActivity,
  activities,
  treadmills,
  defaultTreadmill,
  plannedWorkoutId = null,
  initialSteps = null,
  initialStepMinutes = null,
  onDone = null,
}: {
  /** Inbäddat vid ett planerat laktattest (dagvyn): testet kopplas till
   * passet, stegen förifylls ur planen och formuläret stängs när det
   * sparats i stället för att gå till Laktat-sidan. */
  plannedWorkoutId?: string | null;
  /** speed: stegets verkliga fart; target: stegets planerade fart i text. */
  initialSteps?: { label: string; speed: string; target?: string | null }[] | null;
  initialStepMinutes?: number | null;
  onDone?: (() => void) | null;
  athlete: string | null;
  initialKind: Kind;
  initialDate: string;
  initialActivity: string | null;
  activities: { id: string; name: string | null; date: string }[];
  treadmills: { id: string; name: string; calibrated: boolean; calibration?: Calibration | null }[];
  defaultTreadmill: string | null;
}) {
  const router = useRouter();
  const [kind, setKind] = useState<Kind>(initialKind);
  const [date, setDate] = useState(initialDate);
  const [activityId, setActivityId] = useState<string>(initialActivity ?? "");
  const [surface, setSurface] = useState<Surface>(initialKind === "steg" ? "lopband" : "bana_ute");
  const [incline, setIncline] = useState(String(STEP_PROTOCOL.inclinePct));
  const [treadmillId, setTreadmillId] = useState(defaultTreadmill ?? "");
  const [analyzer, setAnalyzer] = useState(ANALYZERS[0]);
  const [stepMin, setStepMin] = useState(String(initialStepMinutes ?? STEP_PROTOCOL.stepMinutes));
  const [rows, setRows] = useState<Row[]>(
    initialSteps
      ? [emptyRow("Vila"), ...initialSteps.map((st) => ({ ...emptyRow(st.label), speed: st.speed, target: st.target ?? null, planned: st.speed }))]
      : initialKind === "steg"
        ? stegRows()
        : passRows(),
  );
  const [lt, setLt] = useState({ lt1Hr: "", lt1Speed: "", lt2Hr: "", lt2Speed: "" });
  const [useAsThresholds, setUseAsThresholds] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const dayActs = activities.filter((a) => a.date === date);
  const stickText = kind === "steg" ? stickLine(num(stepMin), rows.filter((r) => r.label !== "Vila").length) : null;
  const stepHelp = (
    <span className="text-xs text-[var(--ink-3)]">
      Förslag {STEP_PROTOCOL.stepMinutes} minuter, samma som testet 29/9: klockan visar steg på fyra minuter utan paus
      emellan. Håll samma tid från test till test. Steglängden påverkar laktatet, så med en annan tid går testen inte att
      jämföra.
    </span>
  );
  const band = treadmills.find((t) => t.id === treadmillId) ?? null;
  /* Omräkningen till bandets visade fart får en egen kolumn (2026-12-15,
   * begärt), bara när ett mätt band är valt för löpband. min/km visas alltid. */
  const beltCol = surface === "lopband" && !!band?.calibration;
  /* Stegtestet har en kolumn för när sticket tas (2026-12-15, begärt). För
   * att den ska få plats på 390 px är stegets namn bara text där — "Steg 3"
   * döps aldrig om — och fälten saknar platshållare; rubriken säger vad de är. */
  const timeCol = kind === "steg";
  const cols = timeCol
    ? beltCol
      ? "grid-cols-[2.1rem_2.3rem_minmax(0,1fr)_2.6rem_2.7rem_minmax(0,1fr)_minmax(0,1.1fr)_minmax(0,1fr)]"
      : "grid-cols-[2.1rem_2.3rem_minmax(0,1fr)_2.6rem_minmax(0,1fr)_minmax(0,1.1fr)_minmax(0,1fr)]"
    : beltCol
      ? "grid-cols-[minmax(0,1fr)_minmax(0,0.75fr)_2.4rem_2.5rem_minmax(0,0.8fr)_minmax(0,0.9fr)_minmax(0,0.85fr)]"
      : "grid-cols-[minmax(0,1fr)_minmax(0,0.9fr)_2.4rem_minmax(0,0.8fr)_minmax(0,0.9fr)_minmax(0,0.8fr)]";
  /** Klocktiden för radens stick: vila före start, sedan i slutet av varje steg. */
  const stepMinNum = num(stepMin);
  const stickAt = (i: number): string => {
    if (rows[i].label === "Vila") return "före";
    const k = rows.slice(0, i + 1).filter((r) => r.label !== "Vila").length;
    return stepMinNum && stepMinNum > 0 ? clock(k * stepMinNum) : "–";
  };

  function switchKind(k: Kind) {
    setKind(k);
    setRows(k === "steg" ? stegRows() : passRows());
    if (k === "steg") setSurface("lopband");
  }

  /* Appens förslag ur kurvan (lib/lactate-thresholds.ts), räknat på det som
   * fyllts i hittills. Fyller bara i fälten; tolkaren justerar. */
  const [suggestNote, setSuggestNote] = useState<string | null>(null);
  function fillSuggestion() {
    const pts = rows
      .filter((r) => r.label !== "Vila" && r.speed.trim() && r.mmol.trim())
      .map((r) => ({ speedKmh: parseBeltSpeed(r.speed)?.kmh ?? NaN, heartRate: num(r.hr), lactateMmol: num(r.mmol) ?? NaN }))
      .filter((p) => Number.isFinite(p.speedKmh) && Number.isFinite(p.lactateMmol))
      .map((p) => ({ ...p, heartRate: p.heartRate != null && Number.isFinite(p.heartRate) ? p.heartRate : null }));
    const sg = suggestThresholds(pts);
    setLt({
      lt1Hr: sg.lt1?.heartRate != null ? String(sg.lt1.heartRate) : "",
      lt1Speed: sg.lt1 ? kmhTxt(sg.lt1.speedKmh) : "",
      lt2Hr: sg.lt2?.heartRate != null ? String(sg.lt2.heartRate) : "",
      lt2Speed: sg.lt2 ? kmhTxt(sg.lt2.speedKmh) : "",
    });
    setSuggestNote(sg.missing ?? "Förslaget är ifyllt. Justera innan du sparar.");
  }
  const suggestBlock = (
    <div className="flex flex-col gap-1">
      <button type="button" className={`${buttonClass} self-start`} onClick={fillSuggestion}>
        Fyll i appens förslag ur kurvan
      </button>
      {suggestNote && <span className="text-sm text-[var(--ink-2)]">{suggestNote}</span>}
      <span className="text-xs text-[var(--ink-3)]">{SUGGESTION_METHOD}</span>
    </div>
  );
  const activeLabel = (
    <span>
      Gör till aktivt test
      <span className="block text-xs text-[var(--ink-3)]">
        Trösklarna gäller från testdatumet och framåt: plan mot utfall och Form räknar mot dem, och pulszonerna räknas
        om ur dem. Pass före testet räknas mot trösklarna och zonerna som gällde då. Zonerna går att justera på Laktat.
      </span>
    </span>
  );

  function setRow(i: number, patch: Partial<Row>) {
    setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  }

  function submit() {
    setError(null);
    const stepSec = Math.round((num(stepMin) ?? 4) * 60);
    const samples: SampleInput[] = [];
    let stepNo = 0;
    for (const r of rows) {
      const mmol = num(r.mmol);
      const isRest = kind === "steg" && r.label === "Vila";
      if (!isRest && kind === "steg" && (r.speed.trim() || r.mmol.trim())) stepNo++;
      if (mmol == null) continue;
      const speed = r.speed.trim() ? parseBeltSpeed(r.speed) : null;
      if (r.speed.trim() && !speed) return setError(`Farten "${r.speed}" går inte att läsa. Skriv till exempel 4:00 eller 15,0.`);
      const hr = num(r.hr);
      const rpe = num(r.rpe);
      if ([mmol, hr, rpe].some((v) => Number.isNaN(v))) return setError(`Raden "${r.label || "utan namn"}" har ett tal som inte går att läsa.`);
      samples.push({
        label: r.label || null,
        offsetSeconds: kind === "steg" ? (isRest ? 0 : stepNo * stepSec) : null,
        speedKmh: speed?.kmh ?? null,
        heartRate: hr,
        lactateMmol: mmol,
        rpe,
      });
    }
    const sp = (s: string) => (s.trim() ? (parseBeltSpeed(s)?.kmh ?? NaN) : null);
    const lt1Speed = sp(lt.lt1Speed);
    const lt2Speed = sp(lt.lt2Speed);
    if (Number.isNaN(lt1Speed) || Number.isNaN(lt2Speed)) return setError("En tröskelfart går inte att läsa.");
    start(async () => {
      const res = await saveLactateTest({
        athlete,
        testedOn: date,
        kind,
        surface,
        inclinePct: surface === "lopband" ? num(incline) : null,
        treadmillId: surface === "lopband" && treadmillId ? treadmillId : null,
        analyzer,
        activityId: activityId || null,
        lt1Hr: kind === "steg" ? num(lt.lt1Hr) : null,
        lt1SpeedKmh: kind === "steg" ? lt1Speed : null,
        lt2Hr: kind === "steg" ? num(lt.lt2Hr) : null,
        lt2SpeedKmh: kind === "steg" ? lt2Speed : null,
        note,
        useAsThresholds: kind === "steg" && useAsThresholds,
        samples,
        plannedWorkoutId,
      });
      if (!res.ok) return setError(res.error);
      if (onDone) {
        onDone();
        router.refresh();
        return;
      }
      router.push(athlete ? `/laktat?athlete=${athlete}` : "/laktat");
      router.refresh();
    });
  }

  const pill = (on: boolean) =>
    `rounded-full border px-3 py-1 text-sm ${on ? "border-[var(--foreground)] font-semibold text-[var(--foreground)]" : "border-[var(--line)] text-[var(--ink-2)]"}`;

  /* Inbäddat vid ett planerat laktattest (2026-12-01, begärt): stegtabellen
   * först, med puls, laktat och Borg per steg och farten i båda enheterna.
   * Inställningarna (mätare, band, kopplat pass) ligger fällda under. */
  if (plannedWorkoutId) {
    return (
      <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1">
        {stickText && <p className="pb-1 text-sm text-[var(--ink-2)]">{stickText}</p>}
        <div className="grid grid-cols-[2.4rem_repeat(4,minmax(0,1fr))] gap-1.5 text-xs text-[var(--ink-3)]">
          <span>Tid</span>
          <span>Fart</span>
          <span>Puls</span>
          <span>Laktat</span>
          <span>Borg</span>
        </div>
        {rows.map((r, i) => {
          const rest = r.label === "Vila";
          // Stegets rubrik visar planen; under fältet bara när farten ändrats.
          const changed = !rest && r.speed.trim() !== (r.planned ?? "").trim();
          const other = changed ? otherUnit(r.speed) : null;
          const v = !changed || !r.speed.trim() ? null : parseBeltSpeed(r.speed);
          const beltSet = v && band?.calibration ? setKmhFor(band.calibration, v.kmh) : null;
          return (
            <div key={i} className="flex flex-col gap-1 border-t border-[var(--line)] py-2 first:border-t-0">
              <span className="tabular text-sm">
                <span className="font-semibold text-[var(--foreground)]">{rest ? "Vila före start" : r.label}</span>
                {r.target && <span className="text-[var(--ink-2)]"> · {r.target}</span>}
              </span>
              <div className="grid grid-cols-[2.4rem_repeat(4,minmax(0,1fr))] items-start gap-1.5">
                <span className="tabular pt-1.5 text-sm text-[var(--ink-2)]" aria-label={`Stick, ${r.label}`}>{stickAt(i)}</span>
                <div className="flex min-w-0 flex-col gap-0.5">
                  <input
                    value={rest ? "" : r.speed}
                    onChange={(e) => setRow(i, { speed: e.target.value })}
                    placeholder={rest ? "–" : ""}
                    disabled={rest}
                    inputMode="decimal"
                    aria-label={`Fart, ${r.label}`}
                    className={`${fieldClass} w-full min-w-0`}
                  />
                  {other && <span className="tabular text-xs text-[var(--ink-3)]">{other}</span>}
                  {beltSet && <span className="tabular text-xs text-[var(--ink-3)]">bandet {kmhTxt(beltSet)}</span>}
                </div>
                <input value={r.hr} onChange={(e) => setRow(i, { hr: e.target.value })} inputMode="numeric" placeholder="puls" aria-label={`Puls, ${r.label}`} className={`${fieldClass} w-full min-w-0`} />
                <input value={r.mmol} onChange={(e) => setRow(i, { mmol: e.target.value })} inputMode="decimal" placeholder="mmol" aria-label={`Laktat, ${r.label}`} className={`${fieldClass} w-full min-w-0`} />
                <input value={r.rpe} onChange={(e) => setRow(i, { rpe: e.target.value })} inputMode="numeric" placeholder="6–20" aria-label={`Borg, ${r.label}`} className={`${fieldClass} w-full min-w-0`} />
              </div>
            </div>
          );
        })}
        <button
          type="button"
          className="self-start text-sm text-[var(--ink-2)] underline"
          onClick={() => setRows([...rows, emptyRow(`Steg ${rows.filter((r) => r.label !== "Vila").length + 1}`)])}
        >
          Ett steg till
        </button>
        <p className="text-xs text-[var(--ink-3)]">
          {band?.calibrated
            ? `Farten är verklig fart, förifylld med stegets planerade. Under står vad ${band.name} ska ställas på för den.`
            : "Verklig fart, som min/km (4:00) eller km/h (15,0)."}{" "}
          Laktat i mmol/l, Borg 6–20. Steg utan laktat hoppas över.
        </p>
      </div>
      {kind === "steg" && (
        <div className="flex flex-col gap-2">
          <span className="text-sm">Trösklarna, om testet är tolkat</span>
          {suggestBlock}
          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-sm">
              LT1, puls
              <input value={lt.lt1Hr} onChange={(e) => setLt({ ...lt, lt1Hr: e.target.value })} inputMode="numeric" className={fieldClass} />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              LT1, fart
              <input value={lt.lt1Speed} onChange={(e) => setLt({ ...lt, lt1Speed: e.target.value })} placeholder="4:45" className={fieldClass} />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              LT2, puls
              <input value={lt.lt2Hr} onChange={(e) => setLt({ ...lt, lt2Hr: e.target.value })} inputMode="numeric" className={fieldClass} />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              LT2, fart
              <input value={lt.lt2Speed} onChange={(e) => setLt({ ...lt, lt2Speed: e.target.value })} placeholder="4:05" className={fieldClass} />
            </label>
          </div>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" checked={useAsThresholds} onChange={(e) => setUseAsThresholds(e.target.checked)} className="mt-1" />
            {activeLabel}
          </label>
        </div>
      )}

        <details className="group/set">
          <summary className="flex cursor-pointer list-none items-center gap-1 text-sm text-[var(--ink-2)] [&::-webkit-details-marker]:hidden">
            <span aria-hidden className="text-[var(--ink-3)] transition-transform group-open/set:rotate-90">›</span>
            Mätare, band och klockans pass
          </summary>
          <div className="mt-3 flex flex-col gap-5">
      <div className="grid grid-cols-2 gap-3">
        {!plannedWorkoutId && (
          <label className="flex flex-col gap-1 text-sm">
            Datum
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={fieldClass} />
          </label>
        )}
        <label className="flex flex-col gap-1 text-sm">
          Mätare
          <select value={analyzer} onChange={(e) => setAnalyzer(e.target.value)} className={fieldClass}>
            {ANALYZERS.map((a) => (
              <option key={a}>{a}</option>
            ))}
          </select>
        </label>
        <label className="col-span-2 flex flex-col gap-1 text-sm">
          Passet
          <select value={activityId} onChange={(e) => setActivityId(e.target.value)} className={fieldClass}>
            <option value="">{dayActs.length ? "Inte kopplat till ett pass" : "Inget pass från klockan den dagen"}</option>
            {dayActs.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name ?? "Pass"}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="flex flex-col gap-2">
        <span className="text-sm">Underlag</span>
        <div className="flex flex-wrap gap-2">
          {(Object.keys(SURFACE_LABELS) as Surface[]).map((s) => (
            <button key={s} type="button" aria-pressed={surface === s} className={pill(surface === s)} onClick={() => setSurface(s)}>
              {SURFACE_LABELS[s]}
            </button>
          ))}
        </div>
        {surface === "lopband" && (
          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-sm">
              Lutning, %
              <input value={incline} onChange={(e) => setIncline(e.target.value)} inputMode="decimal" className={fieldClass} />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              Bandet
              <select value={treadmillId} onChange={(e) => setTreadmillId(e.target.value)} className={fieldClass}>
                <option value="">Inte mätt</option>
                {treadmills.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                    {t.calibrated ? "" : " (inte mätt)"}
                  </option>
                ))}
              </select>
            </label>
            <p className="col-span-2 text-xs text-[var(--ink-3)]">
              {band?.calibrated
                ? `Skriv verklig fart. Vad ${band.name} ska ställas på räknas fram med bandets mätning.`
                : "Skriv verklig fart. Utan ett mätt band är det bandets visade fart, som kan avvika."}
            </p>
          </div>
        )}
      </div>

      {kind === "steg" && (
        <label className="flex flex-col gap-1 text-sm">
          Tid mellan mätningarna
          <span className="flex items-center gap-2">
            <input value={stepMin} onChange={(e) => setStepMin(e.target.value)} inputMode="decimal" className={`${fieldClass} w-20`} />
            <span className="text-[var(--ink-2)]">minuter per steg</span>
          </span>
          {stepHelp}
        </label>
      )}

          </div>
        </details>
      <label className="flex flex-col gap-1 text-sm">
        Anteckning
        <textarea value={note} onChange={(e) => setNote(e.target.value)} className={textareaClass} placeholder="Väder, hur det kändes, avbrutet steg …" />
      </label>

      {error && <p className="text-sm text-[var(--foreground)]">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={primaryButtonClass} disabled={pending} onClick={submit}>
          {pending ? "Sparar…" : "Spara testet"}
        </button>
        {!plannedWorkoutId && (
          <button type="button" className={buttonClass} onClick={() => (onDone ? onDone() : router.back())}>
            Avbryt
          </button>
        )}
      </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      {!plannedWorkoutId && (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Typ av test">
          {(["steg", "pass"] as const).map((k) => (
            <button key={k} type="button" aria-pressed={kind === k} className={pill(kind === k)} onClick={() => switchKind(k)}>
              {k === "steg" ? "Stegtest" : "Under ett pass"}
            </button>
          ))}
        </div>
      )}

      {kind === "steg" && !plannedWorkoutId && (
        <div className="flex flex-col gap-1 rounded-[10px] px-3 py-2.5 text-sm text-[var(--ink-2)]" style={{ backgroundColor: "var(--surface-insight)" }}>
          <span className="font-semibold text-[var(--foreground)]">Samma upplägg som testet 29/9</span>
          <span>
            Löpband utan lutning. Stick i vila före start. Sedan {STEP_PROTOCOL.stepMinutes} minuter per steg från{" "}
            {STEP_PROTOCOL.startKmh} km/h, {STEP_PROTOCOL.incrementKmh} km/h mer per steg. Laktat, puls och Borg i slutet
            av varje steg, tills ett steg inte går att fullfölja. Då går testet att jämföra med det förra.
          </span>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3">
        {!plannedWorkoutId && (
          <label className="flex flex-col gap-1 text-sm">
            Datum
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={fieldClass} />
          </label>
        )}
        <label className="flex flex-col gap-1 text-sm">
          Mätare
          <select value={analyzer} onChange={(e) => setAnalyzer(e.target.value)} className={fieldClass}>
            {ANALYZERS.map((a) => (
              <option key={a}>{a}</option>
            ))}
          </select>
        </label>
        <label className="col-span-2 flex flex-col gap-1 text-sm">
          Passet
          <select value={activityId} onChange={(e) => setActivityId(e.target.value)} className={fieldClass}>
            <option value="">{dayActs.length ? "Inte kopplat till ett pass" : "Inget pass från klockan den dagen"}</option>
            {dayActs.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name ?? "Pass"}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="flex flex-col gap-2">
        <span className="text-sm">Underlag</span>
        <div className="flex flex-wrap gap-2">
          {(Object.keys(SURFACE_LABELS) as Surface[]).map((s) => (
            <button key={s} type="button" aria-pressed={surface === s} className={pill(surface === s)} onClick={() => setSurface(s)}>
              {SURFACE_LABELS[s]}
            </button>
          ))}
        </div>
        {surface === "lopband" && (
          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-sm">
              Lutning, %
              <input value={incline} onChange={(e) => setIncline(e.target.value)} inputMode="decimal" className={fieldClass} />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              Bandet
              <select value={treadmillId} onChange={(e) => setTreadmillId(e.target.value)} className={fieldClass}>
                <option value="">Inte mätt</option>
                {treadmills.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                    {t.calibrated ? "" : " (inte mätt)"}
                  </option>
                ))}
              </select>
            </label>
            <p className="col-span-2 text-xs text-[var(--ink-3)]">
              {band?.calibrated
                ? `Skriv verklig fart. Vad ${band.name} ska ställas på räknas fram med bandets mätning.`
                : "Skriv verklig fart. Utan ett mätt band är det bandets visade fart, som kan avvika."}
            </p>
          </div>
        )}
      </div>

      {kind === "steg" && (
        <label className="flex flex-col gap-1 text-sm">
          Tid mellan mätningarna
          <span className="flex items-center gap-2">
            <input value={stepMin} onChange={(e) => setStepMin(e.target.value)} inputMode="decimal" className={`${fieldClass} w-20`} />
            <span className="text-[var(--ink-2)]">minuter per steg</span>
          </span>
          {stepHelp}
        </label>
      )}

      <div className="flex flex-col gap-2">
        <span className="text-sm">{kind === "steg" ? "Stegen" : "Sticken"}</span>
        {stickText && <p className="text-sm text-[var(--ink-2)]">{stickText}</p>}
        <div className={`grid ${cols} ${timeCol ? "gap-1" : "gap-1.5"} text-xs text-[var(--ink-3)]`}>
          <span>{kind === "steg" ? "Steg" : "När"}</span>
          {timeCol && <span>Tid</span>}
          <span>Fart</span>
          <span>min/km</span>
          {beltCol && <span title={`Vad ${band?.name} ska ställas på`}>Bandet</span>}
          <span>Puls</span>
          <span>Laktat</span>
          <span>Borg</span>
        </div>
        {rows.map((r, i) => {
          const v = r.speed.trim() ? parseBeltSpeed(r.speed) : null;
          return (
          <div key={i} className={`grid ${cols} items-center ${timeCol ? "gap-1" : "gap-1.5"}`}>
            {timeCol ? (
              <span className="tabular text-sm text-[var(--foreground)]">{r.label.replace(/^Steg\s*/, "")}</span>
            ) : (
              <input
                value={r.label}
                onChange={(e) => setRow(i, { label: e.target.value })}
                placeholder="Efter rep 2"
                aria-label="Steg eller när"
                className={`${fieldClass} min-w-0`}
              />
            )}
            {timeCol && (
              <span className="tabular text-sm text-[var(--ink-2)]" aria-label={`Stick, ${r.label}`}>
                {stickAt(i)}
              </span>
            )}
            <input
              value={r.speed}
              onChange={(e) => setRow(i, { speed: e.target.value })}
              placeholder={r.label === "Vila" ? "–" : i === 0 ? "4:00" : ""}
              disabled={kind === "steg" && r.label === "Vila"}
              inputMode="decimal"
              aria-label="Fart"
              className={`${fieldClass} min-w-0`}
            />
            <span className="tabular text-sm text-[var(--ink-2)]" aria-label="Tempo, min/km">
              {v ? paceTxt(v.kmh) : "–"}
            </span>
            {beltCol && (
              <span className="tabular text-sm text-[var(--ink-2)]" aria-label={`${band?.name} ställs på, km/h`}>
                {v && band?.calibration ? kmhTxt(setKmhFor(band.calibration, v.kmh)) : "–"}
              </span>
            )}
            <input value={r.hr} onChange={(e) => setRow(i, { hr: e.target.value })} inputMode="numeric" placeholder={timeCol ? "" : "puls"} aria-label="Puls" className={`${fieldClass} min-w-0`} />
            <input value={r.mmol} onChange={(e) => setRow(i, { mmol: e.target.value })} inputMode="decimal" placeholder={timeCol ? "" : "mmol"} aria-label="Laktat, mmol/l" className={`${fieldClass} min-w-0`} />
            <input value={r.rpe} onChange={(e) => setRow(i, { rpe: e.target.value })} inputMode="numeric" placeholder={timeCol ? "" : "6–20"} aria-label="Borg 6–20" className={`${fieldClass} min-w-0`} />
          </div>
          );
        })}
        <button
          type="button"
          className="self-start text-sm text-[var(--ink-2)] underline"
          onClick={() =>
            setRows([...rows, emptyRow(kind === "steg" ? `Steg ${rows.filter((r) => r.label !== "Vila").length + 1}` : "")])
          }
        >
          {kind === "steg" ? "Ett steg till" : "Ett stick till"}
        </button>
        <p className="text-xs text-[var(--ink-3)]">
          Verklig fart som min/km (4:00) eller km/h (15,0).
          {beltCol ? ` Bandet är vad ${band?.name} ska ställas på för den farten, räknat med bandets mätning.` : ""} Laktat i
          mmol/l. Borg (6–20) är frivillig. Rader utan laktat hoppas över.
        </p>
      </div>

      {kind === "steg" && (
        <div className="flex flex-col gap-2">
          <span className="text-sm">Trösklarna, om testet är tolkat</span>
          {suggestBlock}
          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-sm">
              LT1, puls
              <input value={lt.lt1Hr} onChange={(e) => setLt({ ...lt, lt1Hr: e.target.value })} inputMode="numeric" className={fieldClass} />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              LT1, fart
              <input value={lt.lt1Speed} onChange={(e) => setLt({ ...lt, lt1Speed: e.target.value })} placeholder="4:45" className={fieldClass} />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              LT2, puls
              <input value={lt.lt2Hr} onChange={(e) => setLt({ ...lt, lt2Hr: e.target.value })} inputMode="numeric" className={fieldClass} />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              LT2, fart
              <input value={lt.lt2Speed} onChange={(e) => setLt({ ...lt, lt2Speed: e.target.value })} placeholder="4:05" className={fieldClass} />
            </label>
          </div>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" checked={useAsThresholds} onChange={(e) => setUseAsThresholds(e.target.checked)} className="mt-1" />
            {activeLabel}
          </label>
        </div>
      )}

      <label className="flex flex-col gap-1 text-sm">
        Anteckning
        <textarea value={note} onChange={(e) => setNote(e.target.value)} className={textareaClass} placeholder="Väder, hur det kändes, avbrutet steg …" />
      </label>

      {error && <p className="text-sm text-[var(--foreground)]">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={primaryButtonClass} disabled={pending} onClick={submit}>
          {pending ? "Sparar…" : "Spara testet"}
        </button>
        {!plannedWorkoutId && (
          <button type="button" className={buttonClass} onClick={() => (onDone ? onDone() : router.back())}>
            Avbryt
          </button>
        )}
      </div>
    </div>
  );
}
