"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { buttonClass, fieldClass, primaryButtonClass, smallButtonClass } from "@/components/ui/controls";
import { ANALYZERS, SURFACE_LABELS } from "@/lib/lactate-tests";
import { parseBeltSpeed } from "@/lib/treadmill";
import { saveLapLactate, type LapLactateRow } from "@/app/(app)/laktat/actions";

/* Laktat i varvtabellen (2026-11-30, begärt): fart, puls, laktat och Borg
 * per rep. Fart och slutpuls är förifyllda från klockan och går att ändra
 * (på band är klockans fart ofta fel). Rep utan laktat hoppas över. Sparas
 * som ett laktattest från passet (lactate_tests, kind "pass"), och syns
 * därför också på Laktat-sidan. */

export type LapLactateRep = {
  rep: number;
  /** Repets fart enligt varven, s/km. */
  pace: number | null;
  hrEnd: number | null;
  lactate: number | null;
  rpe: number | null;
};

type Surface = "lopband" | "bana_ute" | "bana_inne" | "vag";

const paceText = (s: number | null) =>
  s == null ? "" : `${Math.floor(Math.round(s) / 60)}:${String(Math.round(s) % 60).padStart(2, "0")}`;
const num = (s: string) => (s.trim() === "" ? null : Number(s.trim().replace(",", ".")));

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
      rep: r.rep,
      speed: paceText(r.pace),
      hr: r.hrEnd != null ? String(r.hrEnd) : "",
      mmol: r.lactate != null ? String(r.lactate).replace(".", ",") : "",
      rpe: r.rpe != null ? String(r.rpe) : "",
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
      const hr = num(r.hr);
      const rpe = num(r.rpe);
      if ([mmol, hr, rpe].some((v) => v != null && Number.isNaN(v))) return setError(`Rep ${r.rep} har ett tal som inte går att läsa.`);
      out.push({ rep: r.rep, speedKmh: speed?.kmh ?? null, heartRate: hr, lactateMmol: mmol, rpe });
    }
    start(async () => {
      const res = await saveLapLactate({ activityId, surface, analyzer, rows: out });
      if (!res.ok) return setError(res.error);
      setOpen(false);
      router.refresh();
    });
  }

  const cell = `${fieldClass} w-full min-w-0 px-1.5`;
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
      <div className="grid grid-cols-[2rem_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)] gap-1.5 text-xs text-[var(--ink-3)]">
        <span>#</span>
        <span>Fart</span>
        <span>Puls</span>
        <span>Laktat</span>
        <span>Borg</span>
      </div>
      {rows.map((r, i) => (
        <div key={r.rep} className="grid grid-cols-[2rem_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)] items-center gap-1.5">
          <span className="tabular text-xs text-[var(--ink-3)]">{r.rep}</span>
          {(["speed", "hr", "mmol", "rpe"] as const).map((k) => (
            <input
              key={k}
              value={r[k]}
              onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)))}
              inputMode="decimal"
              placeholder={k === "mmol" ? "mmol" : k === "rpe" ? "6–20" : ""}
              aria-label={`${{ speed: "Fart", hr: "Puls", mmol: "Laktat", rpe: "Borg" }[k]}, rep ${r.rep}`}
              className={cell}
            />
          ))}
        </div>
      ))}
      <p className="text-xs text-[var(--ink-3)]">
        Fart och slutpuls kommer från klockan och kan ändras. Laktat i mmol/l. Borg (6–20) är självskattad. Rep utan laktat
        hoppas över.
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
