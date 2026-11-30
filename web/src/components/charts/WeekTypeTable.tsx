"use client";

import { useState } from "react";

/* Vecka för vecka per passtyp (2026-11-30, begärt: "följa t.ex. distans per
 * intervall, vecka för vecka"). En rad per blockvecka; kolumner för blocket,
 * planen och jämförelseblocket. Passtypen väljs med chips; "Alla" är
 * summan av de valda passtyperna, samma tal som staplarna. */

export type WeekTypeSeries = {
  key: "now" | "plan" | "cmp";
  label: string;
  /** Summa per vecka, null = veckan har inte börjat. */
  total: (number | null)[];
  byType: { label: string; color: string; values: number[] }[];
};

export function WeekTypeTable({
  weeks,
  weekRanges,
  series,
  unit,
  digits = 0,
  currentWeek,
}: {
  /** "v1", "v2" … */
  weeks: string[];
  /** "29/9–5/10" per vecka. */
  weekRanges: string[];
  series: WeekTypeSeries[];
  unit: string;
  digits?: number;
  /** Innevarande vecka, markeras. */
  currentWeek: number | null;
}) {
  const types: { label: string; color: string }[] = [];
  for (const s of series)
    for (const t of s.byType)
      if (!types.some((x) => x.label === t.label) && t.values.some((v) => v > 0)) types.push({ label: t.label, color: t.color });
  const [type, setType] = useState<string | null>(null);
  const fmt = (v: number | null | undefined) =>
    v == null ? "–" : v === 0 ? "–" : Number(v.toFixed(digits)).toLocaleString("sv-SE");
  const value = (s: WeekTypeSeries, w: number) => {
    if (type == null) return s.total[w] ?? null;
    if (s.key === "now" && s.total[w] == null) return null;
    return s.byType.find((t) => t.label === type)?.values[w] ?? 0;
  };
  const sum = (s: WeekTypeSeries) =>
    weeks.reduce((a, _, w) => a + (value(s, w) ?? 0), 0);

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Passtyp i tabellen">
        {[{ label: "Alla", color: "" }, ...types].map((t) => {
          const on = (t.label === "Alla" ? null : t.label) === type;
          return (
            <button
              key={t.label}
              type="button"
              aria-pressed={on}
              onClick={() => setType(t.label === "Alla" ? null : t.label)}
              className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm ${
                on ? "border-[var(--foreground)] font-semibold text-[var(--foreground)]" : "border-[var(--line)] text-[var(--ink-2)]"
              }`}
            >
              {t.color && <span aria-hidden className="inline-block h-2 w-2 rounded-full" style={{ backgroundColor: t.color }} />}
              {t.label}
            </button>
          );
        })}
      </div>
      <table className="tabular w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-[var(--ink-3)]">
            <th className="py-1 pr-2 font-normal">Vecka</th>
            {series.map((s) => (
              <th key={s.key} className="py-1 pl-2 text-right font-normal">
                {s.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeks.map((w, i) => (
            <tr
              key={w}
              className={`border-t border-[var(--line)] ${i === currentWeek ? "bg-[var(--surface-raised)]" : ""}`}
            >
              <td className="py-1 pr-2 text-[var(--ink-2)]">
                {w} <span className="text-xs text-[var(--ink-3)]">{weekRanges[i]}</span>
              </td>
              {series.map((s) => (
                <td
                  key={s.key}
                  className={`py-1 pl-2 text-right ${s.key === "now" ? "font-semibold text-[var(--foreground)]" : "text-[var(--ink-2)]"}`}
                >
                  {fmt(value(s, i))}
                </td>
              ))}
            </tr>
          ))}
          <tr className="border-t border-[var(--ink-3)]">
            <td className="py-1 pr-2 font-medium text-[var(--foreground)]">Totalt</td>
            {series.map((s) => (
              <td key={s.key} className="py-1 pl-2 text-right font-medium text-[var(--foreground)]">
                {fmt(sum(s))} {unit}
              </td>
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  );
}
