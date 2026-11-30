"use client";

import { useState } from "react";
import { CumulativeLineChart, GroupedBarChart, type MarkRow } from "@/components/charts/AnalysisCharts";
import { WeekTypeTable } from "@/components/charts/WeekTypeTable";

/* Blockets graf och veckotabell med ett gemensamt passtypsfilter
 * (2026-11-30, begärt: chipsen ovanför grafen, och de filtrerar både grafen
 * och tabellen). "Alla" = de valda passtyperna staplade, som förut; en
 * passtyp visar bara den, för blocket, planen och jämförelseblocket. */

export type BlockSeries = {
  key: "now" | "plan" | "cmp";
  label: string;
  /** Kort etikett i grafens totalrad. */
  short?: string;
  /** Värde per dag i blocket; för det pågående blocket bara dagarna hittills. */
  daily: number[];
  /** Samma per passtyp. */
  byType: Record<string, number[]>;
};

const sumWeeks = (daily: number[]) => {
  const out: number[] = [];
  for (let i = 0; i < daily.length; i += 7) out.push(daily.slice(i, i + 7).reduce((a, b) => a + b, 0));
  return out;
};
const cum = (v: number[]) => {
  let s = 0;
  return v.map((x) => (s += x));
};

export function BlockChart({
  vy,
  unit,
  digits,
  days,
  weeks,
  groupLabels,
  weekRanges,
  dayLabels,
  defaultWeek,
  defaultDay,
  currentWeek,
  markRows,
  types,
  series,
  ariaLabel,
  nowColor,
  cmpColor,
}: {
  vy: "vecka" | "ack";
  unit: string;
  digits: number;
  days: number;
  weeks: number;
  groupLabels: string[];
  weekRanges: string[];
  dayLabels: string[];
  defaultWeek: number;
  defaultDay: number;
  currentWeek: number | null;
  markRows: MarkRow[];
  types: { label: string; color: string }[];
  series: BlockSeries[];
  ariaLabel: string;
  nowColor: string;
  cmpColor: string;
}) {
  const [type, setType] = useState<string | null>(null);
  // Passtyper med något värde i något av de tre.
  const used = types.filter((t) => series.some((s) => (s.byType[t.label] ?? []).some((v) => v > 0)));
  const pick = (s: BlockSeries) => (type == null ? s.daily : (s.byType[type] ?? []));
  const now = series.find((s) => s.key === "now")!;
  const plan = series.find((s) => s.key === "plan");
  const cmp = series.find((s) => s.key === "cmp");
  const typeColor = type ? (used.find((t) => t.label === type)?.color ?? nowColor) : nowColor;
  const stack = (s: BlockSeries) =>
    type == null && used.length > 1
      ? used.map((t) => ({ label: t.label, color: t.color, values: sumWeeks(s.byType[t.label] ?? []) }))
      : undefined;
  const nowWeeks = sumWeeks(pick(now));
  const groups = Array.from({ length: weeks }, (_, w) => `v${w + 1}`);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Passtyp i grafen och tabellen">
        {[{ label: "Alla", color: "" }, ...used].map((t) => {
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

      {vy === "vecka" ? (
        <GroupedBarChart
          groups={groups}
          groupLabels={groupLabels}
          defaultIndex={defaultWeek}
          markRows={markRows}
          unit={unit}
          noTypeTable
          ariaLabel={type ? `${ariaLabel}, ${type}` : ariaLabel}
          series={[
            ...(cmp
              ? [{ label: cmp.label, short: cmp.short, values: sumWeeks(pick(cmp)), color: cmpColor, style: "outline" as const, ...(stack(cmp) ? { stack: stack(cmp) } : {}) }]
              : []),
            ...(plan ? [{ label: plan.label, short: plan.short, values: sumWeeks(pick(plan)), color: "var(--ink-2)", style: "outline" as const }] : []),
            {
              label: now.label,
              short: now.short,
              values: Array.from({ length: weeks }, (_, w) => (w < nowWeeks.length ? nowWeeks[w] : null)),
              color: typeColor,
              style: "fill" as const,
              ...(stack(now) ? { stack: stack(now) } : {}),
            },
          ]}
        />
      ) : (
        <CumulativeLineChart
          days={days}
          unit={unit}
          ariaLabel={type ? `${ariaLabel}, ${type}` : ariaLabel}
          defaultIndex={defaultDay}
          dayLabels={dayLabels}
          markRows={markRows}
          series={[
            ...(cmp ? [{ label: cmp.label, values: cum(pick(cmp)), color: cmpColor, dashed: true }] : []),
            ...(plan ? [{ label: plan.label, values: cum(pick(plan)), color: "var(--ink-2)", dashed: true }] : []),
            { label: now.label, values: cum(pick(now)), color: typeColor },
          ]}
        />
      )}

      {/* Planen har bara hela passets distans och tid. I blocket är
          uppvärmning och nerjogg i ett kvalitetspass flyttade till Distans
          (lib/quality-split.ts) — samma passtyp betyder alltså inte samma
          sak i de två kolumnerna. */}
      {plan && type && (type === "Tröskel" || type === "Intervaller" || type === "Distans") && (
        <p className="text-xs text-[var(--ink-3)]">
          {type === "Distans"
            ? "Blockets distans innehåller uppvärmning och nerjogg från tröskel- och intervallpassen. Planens distans gör det inte: där ligger de i kvalitetspassens hela distans."
            : `Planens ${type.toLowerCase()} är hela passet, med uppvärmning och nerjogg. Blockets är bara själva ${type === "Tröskel" ? "tröskeldelen" : "intervallerna"}; uppvärmning och nerjogg räknas där som distans.`}
        </p>
      )}
      <WeekTypeTable
        weeks={groups}
        weekRanges={weekRanges}
        unit={unit}
        digits={digits}
        currentWeek={currentWeek}
        series={series.map((s) => {
          const w = sumWeeks(pick(s));
          return {
            key: s.key,
            label: s.label,
            total: s.key === "now" ? Array.from({ length: weeks }, (_, i) => (i < w.length ? w[i] : null)) : w,
          };
        })}
      />
    </div>
  );
}
