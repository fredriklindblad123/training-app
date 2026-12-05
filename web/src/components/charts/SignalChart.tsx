/* En linje per diagram, vecka för vecka (2026-12-05), för vilopuls, HRV och
 * puls vid distansfart (lib/recovery-signals.ts). Ingen sammanvägning och
 * ingen färg som betyder bra eller dåligt: linjen i textfärg, ett grått band
 * för det vanliga och luckor där underlaget inte räcker. Tävlingarna står som
 * markeringar på samma tidsaxel, utan påstående om att linjen förutsäger dem.
 *
 * Ren SVG utan klientkod; <title> ger värdet vid hovring och läsas upp. */

const W = 340;
const H = 150;
const PAD = { l: 34, r: 8, t: 16, b: 22 };

export type SignalWeek = {
  week: string;
  value: number | null;
  /** Bandet för veckan: det vanliga (vilopuls) eller osäkerheten (puls vid fart). */
  band: { lo: number; hi: number } | null;
  /** Text vid hovring. */
  tip: string;
};

function shortDate(d: string): string {
  const [, m, day] = d.split("-").map(Number);
  return `${day}/${m}`;
}

export function SignalChart({
  weeks,
  races,
  zeroLabel,
  ariaLabel,
}: {
  weeks: SignalWeek[];
  races: { date: string; label: string }[];
  /** Ritar en streckad nollinje med den här texten (puls vid fart). */
  zeroLabel?: string;
  ariaLabel: string;
}) {
  const n = weeks.length;
  const vals = weeks.flatMap((w) => [w.value, w.band?.lo, w.band?.hi]).filter((v): v is number => v != null);
  if (zeroLabel) vals.push(0);
  if (vals.length === 0) return null;
  let lo = Math.min(...vals);
  let hi = Math.max(...vals);
  const pad = Math.max(1, (hi - lo) * 0.12);
  lo = Math.floor(lo - pad);
  hi = Math.ceil(hi + pad);
  const step = [1, 2, 5, 10, 20].find((s) => (hi - lo) / s <= 4) ?? 50;
  const ticks: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) ticks.push(v);

  const x = (i: number) => PAD.l + (n <= 1 ? 0.5 : i / (n - 1)) * (W - PAD.l - PAD.r);
  const y = (v: number) => PAD.t + ((hi - v) / (hi - lo)) * (H - PAD.t - PAD.b);
  const first = weeks[0].week;
  const lastDay = new Date(`${weeks[n - 1].week}T00:00:00Z`);
  lastDay.setUTCDate(lastDay.getUTCDate() + 6);
  const span = (lastDay.getTime() - new Date(`${first}T00:00:00Z`).getTime()) / 86400000;
  const xDate = (d: string) =>
    PAD.l + ((new Date(`${d}T00:00:00Z`).getTime() - new Date(`${first}T00:00:00Z`).getTime()) / 86400000 / Math.max(1, span)) * (W - PAD.l - PAD.r);

  // Linjen bryts där en vecka saknar värde.
  const segments: { i: number; v: number }[][] = [];
  let cur: { i: number; v: number }[] = [];
  weeks.forEach((w, i) => {
    if (w.value == null) {
      if (cur.length) segments.push(cur);
      cur = [];
    } else cur.push({ i, v: w.value });
  });
  if (cur.length) segments.push(cur);

  // Bandet ritas veckovis som rektanglar, så att luckor syns.
  const bw = n <= 1 ? 8 : (W - PAD.l - PAD.r) / (n - 1);
  const labelEvery = Math.max(1, Math.ceil(n / 5));

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full text-[var(--ink-3)]" role="img" aria-label={ariaLabel}>
      {ticks.map((v) => (
        <g key={v}>
          <line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} stroke="var(--line)" strokeWidth={1} />
          <text x={PAD.l - 4} y={y(v) + 3} textAnchor="end" fontSize={9} fill="currentColor" className="tabular">
            {v > 0 && zeroLabel ? `+${v}` : v < 0 ? `−${-v}` : v}
          </text>
        </g>
      ))}
      {zeroLabel && (
        <g>
          <line x1={PAD.l} x2={W - PAD.r} y1={y(0)} y2={y(0)} stroke="var(--ink-3)" strokeDasharray="4 3" strokeWidth={1} />
          <title>{zeroLabel}</title>
        </g>
      )}
      {weeks.map((w, i) =>
        w.band ? (
          <rect
            key={`b${i}`}
            x={x(i) - bw / 2}
            width={bw}
            y={y(w.band.hi)}
            height={Math.max(1, y(w.band.lo) - y(w.band.hi))}
            fill="var(--ink-3)"
            fillOpacity={0.14}
          />
        ) : null,
      )}
      {races.map((r) => (
        <g key={r.date + r.label}>
          <line x1={xDate(r.date)} x2={xDate(r.date)} y1={PAD.t - 6} y2={H - PAD.b} stroke="var(--ink-3)" strokeWidth={1} strokeDasharray="2 3" />
          <path d={`M${xDate(r.date) - 4} ${PAD.t - 10} h8 l-4 5 z`} fill="var(--ink-2)">
            <title>{`${shortDate(r.date)}: ${r.label}`}</title>
          </path>
        </g>
      ))}
      {segments.map((seg, k) =>
        seg.length > 1 ? (
          <polyline
            key={k}
            points={seg.map((p) => `${x(p.i)},${y(p.v)}`).join(" ")}
            fill="none"
            stroke="var(--foreground)"
            strokeWidth={2}
            strokeLinejoin="round"
          />
        ) : null,
      )}
      {weeks.map((w, i) =>
        w.value != null ? (
          <g key={`p${i}`}>
            {/* Prickar bara när veckorna får plats; annars bara linjen. Ensam
                vecka mellan två luckor får alltid sin prick. */}
            {(n <= 16 || (weeks[i - 1]?.value == null && weeks[i + 1]?.value == null)) && (
              <circle cx={x(i)} cy={y(w.value)} r={3} fill="var(--foreground)" stroke="var(--surface)" strokeWidth={1.5} />
            )}
            {/* Större osynlig yta för hovring. */}
            <circle cx={x(i)} cy={y(w.value)} r={9} fill="transparent">
              <title>{w.tip}</title>
            </circle>
          </g>
        ) : null,
      )}
      {weeks.map((w, i) =>
        i % labelEvery === 0 ? (
          <text key={`x${i}`} x={x(i)} y={H - 6} textAnchor="middle" fontSize={9} fill="currentColor" className="tabular">
            {shortDate(w.week)}
          </text>
        ) : null,
      )}
    </svg>
  );
}
