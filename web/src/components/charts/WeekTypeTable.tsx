/* Vecka för vecka (2026-11-30, begärt: "följa t.ex. distans per intervall,
 * vecka för vecka"). En rad per blockvecka, kolumner för blocket, planen och
 * jämförelseblocket. Passtypen väljs ovanför grafen (BlockChart) och gäller
 * både grafen och tabellen. */

export type WeekTypeSeries = {
  key: "now" | "plan" | "cmp";
  label: string;
  /** Summa per vecka, null = veckan har inte börjat. */
  total: (number | null)[];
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
  const fmt = (v: number | null | undefined) =>
    v == null || v === 0 ? "–" : Number(v.toFixed(digits)).toLocaleString("sv-SE");
  const sum = (s: WeekTypeSeries) => s.total.reduce<number>((a, v) => a + (v ?? 0), 0);

  return (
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
          <tr key={w} className={`border-t border-[var(--line)] ${i === currentWeek ? "bg-[var(--surface-raised)]" : ""}`}>
            <td className="py-1 pr-2 text-[var(--ink-2)]">
              {w} <span className="text-xs text-[var(--ink-3)]">{weekRanges[i]}</span>
            </td>
            {series.map((s) => (
              <td
                key={s.key}
                className={`py-1 pl-2 text-right ${s.key === "now" ? "font-semibold text-[var(--foreground)]" : "text-[var(--ink-2)]"}`}
              >
                {fmt(s.total[i])}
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
  );
}
