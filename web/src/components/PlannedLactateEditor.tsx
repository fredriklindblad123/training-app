"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { buttonClass, fieldClass, primaryButtonClass, smallButtonClass } from "@/components/ui/controls";
import { ANALYZERS, SURFACE_LABELS } from "@/lib/lactate-tests";
import { parseBeltSpeed } from "@/lib/treadmill";
import { savePlannedLactate, type PlannedLactateRow } from "@/app/(app)/laktat/actions";

/* Laktat per planerad intervall (2026-12-01, begärt: "nya kolumner till de
 * befintliga planerade intervallerna … en rad per intervall så att man kan
 * koppla en laktatmätning till en specifik intervall").
 *
 * Planens repgrupper fälls ut till en rad per intervall: 6 × 5 min blir sex
 * rader. Fart, puls, laktat och Borg per rad. Farten är förifylld med den
 * planerade som ledtråd, inte som värde. Fungerar innan passet kommit från
 * klockan; efter synken hamnar värdena på motsvarande rep i varvtabellen. */

export type PlannedRep = { rep: number; planned: string; plannedPace: number | null };
export type RepValue = { speedKmh: number | null; heartRate: number | null; mmol: number; rpe: number | null };

type Surface = "lopband" | "bana_ute" | "bana_inne" | "vag";

const paceText = (s: number | null | undefined) =>
  s == null ? "" : `${Math.floor(Math.round(s) / 60)}:${String(Math.round(s) % 60).padStart(2, "0")}`;
const num = (s: string) => (s.trim() === "" ? null : Number(s.trim().replace(",", ".")));
const mmolText = (v: number) => v.toLocaleString("sv-SE", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const COLS = "grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,0.9fr)_minmax(0,0.9fr)_minmax(0,0.8fr)]";

export function PlannedLactateEditor({
  plannedId,
  reps,
  existing,
  defaultSurface,
  defaultAnalyzer,
}: {
  plannedId: string;
  reps: PlannedRep[];
  existing: Record<number, RepValue>;
  defaultSurface: Surface;
  defaultAnalyzer: string | null;
}) {
  const router = useRouter();
  const hasValues = Object.keys(existing).length > 0;
  const [open, setOpen] = useState(false);
  const [surface, setSurface] = useState<Surface>(defaultSurface);
  const [analyzer, setAnalyzer] = useState(defaultAnalyzer ?? ANALYZERS[0]);
  const [rows, setRows] = useState(() =>
    reps.map((r) => {
      const v = existing[r.rep];
      return {
        ...r,
        speed: v?.speedKmh ? paceText(3600 / v.speedKmh) : "",
        hr: v?.heartRate != null ? String(v.heartRate) : "",
        mmol: v ? String(v.mmol).replace(".", ",") : "",
        rpe: v?.rpe != null ? String(v.rpe) : "",
      };
    }),
  );
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (!open) {
    return (
      <div className="flex flex-col gap-2">
        {hasValues && (
          <table className="tabular w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-[var(--ink-3)]">
                <th className="py-1 pr-2 font-normal">Intervall</th>
                <th className="py-1 pr-2 font-normal">Fart</th>
                <th className="py-1 pr-2 font-normal">Puls</th>
                <th className="py-1 pr-2 font-normal">Laktat</th>
                <th className="py-1 font-normal">Borg</th>
              </tr>
            </thead>
            <tbody>
              {reps.map((r) => {
                const v = existing[r.rep];
                return (
                  <tr key={r.rep} className="border-t border-[var(--line)]">
                    <td className="py-1 pr-2 text-[var(--ink-2)]">
                      {r.rep} <span className="text-xs text-[var(--ink-3)]">{r.planned}</span>
                    </td>
                    <td className="py-1 pr-2 text-[var(--ink-2)]">{v?.speedKmh ? paceText(3600 / v.speedKmh) : "–"}</td>
                    <td className="py-1 pr-2 text-[var(--ink-2)]">{v?.heartRate ?? "–"}</td>
                    <td className="py-1 pr-2 font-semibold text-[var(--foreground)]">{v ? mmolText(v.mmol) : "–"}</td>
                    <td className="py-1 text-[var(--ink-2)]">{v?.rpe ?? "–"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <button type="button" className={`${smallButtonClass} self-start`} onClick={() => setOpen(true)}>
          {hasValues ? "Ändra laktat" : "Lägg till laktat"}
        </button>
      </div>
    );
  }

  function save() {
    setError(null);
    const out: PlannedLactateRow[] = [];
    for (const r of rows) {
      const mmol = num(r.mmol);
      if (mmol == null) continue;
      const speed = r.speed.trim() ? parseBeltSpeed(r.speed) : null;
      if (r.speed.trim() && !speed) return setError(`Farten "${r.speed}" på intervall ${r.rep} går inte att läsa.`);
      const hr = num(r.hr);
      const rpe = num(r.rpe);
      if ([mmol, hr, rpe].some((v) => v != null && Number.isNaN(v))) return setError(`Intervall ${r.rep} har ett tal som inte går att läsa.`);
      out.push({ rep: r.rep, planned: r.planned, speedKmh: speed?.kmh ?? null, heartRate: hr, lactateMmol: mmol, rpe });
    }
    start(async () => {
      try {
        const res = await savePlannedLactate({ plannedWorkoutId: plannedId, surface, analyzer, rows: out });
        if (!res.ok) return setError(res.error);
        setOpen(false);
        router.refresh();
      } catch {
        setError("Det gick inte att spara. Ladda om sidan och försök igen.");
      }
    });
  }

  const cell = `${fieldClass} w-full min-w-0 px-1.5`;
  return (
    <div className="flex flex-col gap-2 rounded-[10px] border border-[var(--line)] p-3">
      <span className="text-sm font-medium text-[var(--foreground)]">Laktat per intervall</span>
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
        <span>Intervall</span>
        <span>Fart</span>
        <span>Puls</span>
        <span>Laktat, mmol</span>
        <span>Borg</span>
      </div>
      {rows.map((r, i) => (
        <div key={r.rep} className={`grid ${COLS} items-center gap-1.5`}>
          <span className="tabular text-xs leading-tight text-[var(--ink-2)]">
            <span className="font-semibold text-[var(--foreground)]">{r.rep}</span> {r.planned}
          </span>
          {(["speed", "hr", "mmol", "rpe"] as const).map((k) => (
            <input
              key={k}
              value={r[k]}
              onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x)))}
              inputMode="decimal"
              placeholder={k === "speed" ? paceText(r.plannedPace) : ""}
              aria-label={`${{ speed: "Fart", hr: "Puls", mmol: "Laktat", rpe: "Borg" }[k]}, intervall ${r.rep}`}
              className={cell}
            />
          ))}
        </div>
      ))}
      <p className="text-xs text-[var(--ink-3)]">
        En rad per planerad intervall. Fart som min/km, laktat i mmol/l, Borg (6–20) är självskattad. Rader utan laktat
        hoppas över. När passet kommit från klockan syns värdena också i varvtabellen.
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
