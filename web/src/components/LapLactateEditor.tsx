"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { buttonClass, fieldClass, primaryButtonClass, smallButtonClass } from "@/components/ui/controls";
import { ANALYZERS, SURFACE_LABELS } from "@/lib/lactate-tests";
import { parseBeltSpeed } from "@/lib/treadmill";
import { saveLapLactate, type LapLactateRow } from "@/app/(app)/laktat/actions";

/* Laktat i varvtabellen (2026-11-30, begärt).
 *
 * KLOCKAN OCH TESTLEDAREN VAR FÖR SIG. Klockans fart och slutpuls för varje
 * rep står skrivskyddade och sparas som en ögonblicksbild. Testledarens
 * egna värden — fart, puls, laktat och Borg — är egna fält, tomma från
 * början (klockans värde står som ledtråd). Det testledaren skrivit kan
 * alltså aldrig blandas ihop med klockan, och Garmin-synken rör det inte.
 *
 * Varje stick hör till klockans varv (split_index), inte bara till
 * repnumret. Rep utan laktat hoppas över. Sparas som ett laktattest från
 * passet (lactate_tests, kind "pass") och syns också på Laktat-sidan. */

export type LapLactateRep = {
  rep: number;
  splitIndex: number;
  /** Klockans värden för varvet. */
  garminPace: number | null;
  garminHr: number | null;
  garminDuration: number | null;
  /** Testledarens sparade värden (null = inget angett). */
  pace: number | null;
  hr: number | null;
  lactate: number | null;
  rpe: number | null;
};

type Surface = "lopband" | "bana_ute" | "bana_inne" | "vag";

const paceText = (s: number | null) =>
  s == null ? "" : `${Math.floor(Math.round(s) / 60)}:${String(Math.round(s) % 60).padStart(2, "0")}`;
const num = (s: string) => (s.trim() === "" ? null : Number(s.trim().replace(",", ".")));
const COLS = "grid-cols-[1.5rem_minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,0.9fr)_minmax(0,0.9fr)_minmax(0,0.8fr)]";

export function LapLactateEditor({
  activityId,
  reps,
  defaultSurface,
  defaultAnalyzer,
  hasTest,
}: {
  activityId: string;
  reps: LapLactateRep[];
  defaultSurface: Surface;
  defaultAnalyzer: string | null;
  hasTest: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [surface, setSurface] = useState<Surface>(defaultSurface);
  const [analyzer, setAnalyzer] = useState(defaultAnalyzer ?? ANALYZERS[0]);
  const [rows, setRows] = useState(() =>
    reps.map((r) => ({
      ...r,
      speed: paceText(r.pace),
      hrText: r.hr != null ? String(r.hr) : "",
      mmol: r.lactate != null ? String(r.lactate).replace(".", ",") : "",
      rpeText: r.rpe != null ? String(r.rpe) : "",
    })),
  );
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (!open) {
    return (
      <button type="button" className={`${smallButtonClass} self-start`} onClick={() => setOpen(true)}>
        {hasTest ? "Ändra laktat" : "Lägg till laktat"}
      </button>
    );
  }

  function save() {
    setError(null);
    const out: LapLactateRow[] = [];
    for (const r of rows) {
      const mmol = num(r.mmol);
      if (mmol == null) continue;
      const speed = r.speed.trim() ? parseBeltSpeed(r.speed) : null;
      if (r.speed.trim() && !speed) return setError(`Farten "${r.speed}" på rep ${r.rep} går inte att läsa.`);
      const hr = num(r.hrText);
      const rpe = num(r.rpeText);
      if ([mmol, hr, rpe].some((v) => v != null && Number.isNaN(v))) return setError(`Rep ${r.rep} har ett tal som inte går att läsa.`);
      out.push({
        rep: r.rep,
        splitIndex: r.splitIndex,
        garminSpeedKmh: r.garminPace ? 3600 / r.garminPace : null,
        garminHeartRate: r.garminHr,
        garminDurationSeconds: r.garminDuration,
        speedKmh: speed?.kmh ?? null,
        heartRate: hr,
        lactateMmol: mmol,
        rpe,
      });
    }
    start(async () => {
      const res = await saveLapLactate({ activityId, surface, analyzer, rows: out });
      if (!res.ok) return setError(res.error);
      setOpen(false);
      router.refresh();
    });
  }

  const cell = `${fieldClass} w-full min-w-0 px-1.5`;
  const set = (i: number, patch: Partial<(typeof rows)[number]>) => setRows(rows.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  return (
    <div className="flex flex-col gap-2 rounded-[10px] border border-[var(--line)] p-3">
      <span className="text-sm font-medium text-[var(--foreground)]">Laktat per rep</span>
      <div className="grid grid-cols-2 gap-2">
        <label className="flex flex-col gap-1 text-xs text-[var(--ink-2)]">
          Underlag
          <select value={surface} onChange={(e) => setSurface(e.target.value as Surface)} className={fieldClass}>
            {(Object.keys(SURFACE_LABELS) as Surface[]).map((s) => (
              <option key={s} value={s}>
                {SURFACE_LABELS[s]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-[var(--ink-2)]">
          Mätare
          <select value={analyzer} onChange={(e) => setAnalyzer(e.target.value)} className={fieldClass}>
            {ANALYZERS.map((a) => (
              <option key={a}>{a}</option>
            ))}
          </select>
        </label>
      </div>
      <div className={`grid ${COLS} gap-1.5 text-xs text-[var(--ink-3)]`}>
        <span>#</span>
        <span>Klockan</span>
        <span>Fart</span>
        <span>Puls</span>
        <span>Laktat</span>
        <span>Borg</span>
      </div>
      {rows.map((r, i) => (
        <div key={r.splitIndex} className={`grid ${COLS} items-center gap-1.5`}>
          <span className="tabular text-xs text-[var(--ink-3)]">{r.rep}</span>
          <span className="tabular text-xs leading-tight text-[var(--ink-3)]">
            {paceText(r.garminPace) || "–"}
            <br />
            {r.garminHr ?? "–"}
          </span>
          <input value={r.speed} onChange={(e) => set(i, { speed: e.target.value })} inputMode="decimal" placeholder={paceText(r.garminPace)} aria-label={`Fart enligt testet, rep ${r.rep}`} className={cell} />
          <input value={r.hrText} onChange={(e) => set(i, { hrText: e.target.value })} inputMode="numeric" placeholder={r.garminHr != null ? String(r.garminHr) : ""} aria-label={`Puls enligt testet, rep ${r.rep}`} className={cell} />
          <input value={r.mmol} onChange={(e) => set(i, { mmol: e.target.value })} inputMode="decimal" placeholder="mmol" aria-label={`Laktat, rep ${r.rep}`} className={cell} />
          <input value={r.rpeText} onChange={(e) => set(i, { rpeText: e.target.value })} inputMode="numeric" placeholder="6–20" aria-label={`Borg, rep ${r.rep}`} className={cell} />
        </div>
      ))}
      <p className="text-xs text-[var(--ink-3)]">
        Klockan: fart och slutpuls från Garmin, sparas som de är. Fart och puls till höger fyller du i om testet mätte
        något annat (till exempel bandets fart eller pulsen vid sticket); tomt betyder att klockans gäller. Laktat i
        mmol/l. Borg (6–20) är självskattad. Rep utan laktat hoppas över.
      </p>
      {error && <p className="text-sm text-[var(--foreground)]">{error}</p>}
      <div className="flex gap-2">
        <button type="button" className={primaryButtonClass} disabled={pending} onClick={save}>
          {pending ? "Sparar…" : "Spara laktat"}
        </button>
        <button type="button" className={buttonClass} onClick={() => setOpen(false)}>
          Avbryt
        </button>
      </div>
    </div>
  );
}
