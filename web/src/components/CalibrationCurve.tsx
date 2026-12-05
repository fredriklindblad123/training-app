import { actualKmh, kmhToPace, type Calibration, type CalibrationPoint } from "@/lib/treadmill";

/* Kalibreringskurvan: hur mycket bandets visade fart skiljer sig från den
 * verkliga, över bandets farter (2026-11-28).
 *
 * Y-axeln är skillnaden i sekunder per km, inte verklig fart mot visad. Ett
 * band som går 3 % fel ligger annars som en linje nästan exakt på
 * diagonalen, och felet syns inte. Uppåt = bandet går långsammare än det
 * visar. Prickarna är de uppmätta farterna, linjen kalibreringen.
 *
 * Siffrorna står i en tabell under kurvan, inte vid prickarna (2026-12-05,
 * begärt: med fyra farter överlappade texten). Prickarna är numrerade och
 * tabellen har samma nummer. */

const W = 340;
const H = 190;
// Plats överst för axelns rubrik, och till vänster för "+15 s".
const PAD = { l: 38, r: 12, t: 26, b: 30 };
const X_MIN = 9.5; // km/h, 6:19/km — 10 km/h (laktattestets första steg) syns
const X_MAX = 24.5; // km/h, 2:27/km — ner till 2:30 (begärt 2026-12-01)

function fmtPace(kmh: number): string {
  const s = Math.round(kmhToPace(kmh));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function CalibrationCurve({ calibration, points }: { calibration: Calibration; points: CalibrationPoint[] }) {
  const empty = { ...calibration, loadedFactor: null };
  const diff = (set: number, act: number) => kmhToPace(act) - kmhToPace(set);
  const curve: [number, number][] = [];
  for (let k = X_MIN; k <= X_MAX + 1e-9; k += 0.25) curve.push([k, diff(k, actualKmh(empty, k))]);
  const pts = points.map((p) => [p.setKmh, diff(p.setKmh, p.actualKmh)] as [number, number]);
  // Prickarnas nummer i fartordning, lugnast först.
  const rank = points.map((p) => points.filter((q) => q.setKmh < p.setKmh).length);
  const lo = pts.length ? Math.min(...pts.map((p) => p[0])) : X_MIN;
  const hi = pts.length ? Math.max(...pts.map((p) => p[0])) : X_MAX;
  const ys = [...curve.map((c) => c[1]), ...pts.map((p) => p[1]), 0];
  let yMin = Math.floor(Math.min(...ys) - 1);
  let yMax = Math.ceil(Math.max(...ys) + 1);
  if (yMax - yMin < 6) {
    const mid = (yMax + yMin) / 2;
    yMin = Math.floor(mid - 3);
    yMax = Math.ceil(mid + 3);
  }
  // Plats ovanför prickarna för numren.
  if (pts.length > 0) {
    const highest = Math.max(...pts.map((p) => p[1]));
    const needUp = (yMax - yMin) * 0.15;
    if (yMax - highest < needUp) yMax = Math.ceil(highest + needUp);
  }
  const x = (k: number) => PAD.l + ((k - X_MIN) / (X_MAX - X_MIN)) * (W - PAD.l - PAD.r);
  const y = (d: number) => PAD.t + ((yMax - d) / (yMax - yMin)) * (H - PAD.t - PAD.b);
  // Högst sex rader: steget väljs efter hur stort spannet är.
  const step = [1, 2, 5, 10, 20, 50].find((st) => (yMax - yMin) / st <= 6) ?? 100;
  const yTicks: number[] = [];
  for (let v = Math.ceil(yMin / step) * step; v <= yMax; v += step) yTicks.push(v);
  const exActual = actualKmh(empty, 15);
  const exDiff = kmhToPace(exActual) - 240;
  const xTicks = [10, 12, 15, 17.14, 20, 24]; // 6:00 5:00 4:00 3:30 3:00 2:30

  return (
    <figure className="flex flex-col gap-1">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full text-[var(--ink-3)]" role="img" aria-label="Skillnaden mellan bandets visade och verkliga fart, i sekunder per kilometer">
        {yTicks.map((v) => (
          <g key={v}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} stroke="var(--line)" strokeDasharray={v === 0 ? "4 3" : undefined} strokeWidth={v === 0 ? 1.2 : 1} />
            <text x={PAD.l - 5} y={y(v) + 3} textAnchor="end" fontSize={9} fill="currentColor">
              {v > 0 ? `+${v} s` : v < 0 ? `−${-v} s` : "rätt"}
            </text>
          </g>
        ))}
        {/* Axlarnas betydelse i klartext (2026-12-01, begärt: "0 till +25
            är otydligt"). */}
        <text x={4} y={11} fontSize={9} fill="currentColor">
          Sekunder per km som bandet går långsammare (+) eller fortare (−) än det visar
        </text>
        {xTicks.map((k) => (
          <text key={k} x={x(k)} y={H - 14} textAnchor="middle" fontSize={9} fill="currentColor">
            {fmtPace(k)}
          </text>
        ))}
        <text x={W - PAD.r} y={H - 2} textAnchor="end" fontSize={9} fill="currentColor">
          fart som bandet visar, min/km
        </text>
        {/* Heldragen där bandet är mätt, streckad där linjen är förlängd. */}
        {[
          curve.filter(([k]) => k <= lo + 1e-9),
          curve.filter(([k]) => k >= lo - 1e-9 && k <= hi + 1e-9),
          curve.filter(([k]) => k >= hi - 1e-9),
        ].map((seg, i) =>
          seg.length > 1 ? (
            <polyline
              key={i}
              points={seg.map(([k, d]) => `${x(k)},${y(d)}`).join(" ")}
              fill="none"
              stroke="var(--foreground)"
              strokeWidth={i === 1 ? 2 : 1.4}
              strokeDasharray={i === 1 ? undefined : "4 3"}
              strokeLinejoin="round"
            />
          ) : null,
        )}
        {pts.map(([k, d], i) => (
          <circle key={i} cx={x(k)} cy={y(d)} r={4.5} fill="var(--foreground)" stroke="var(--surface)" strokeWidth={2} />
        ))}
        {pts.map(([k, d], i) => (
          <text key={`n${i}`} x={x(k)} y={y(d) - 8} textAnchor="middle" fontSize={9} fontWeight={600} fill="var(--foreground)" stroke="var(--surface)" strokeWidth={3} paintOrder="stroke">
            {rank[i] + 1}
          </text>
        ))}
      </svg>
      {points.length > 0 && (
        <table className="tabular w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-[var(--ink-3)]">
              <th className="w-6 pb-1 font-normal">#</th>
              <th className="pr-2 pb-1 font-normal">Bandet visar</th>
              <th className="pr-2 pb-1 font-normal">Uppmätt</th>
              <th className="pb-1 text-right font-normal">Skillnad</th>
            </tr>
          </thead>
          <tbody>
            {[...points]
              .map((p, i) => ({ p, i }))
              .sort((a, b) => a.p.setKmh - b.p.setKmh)
              .map(({ p, i }) => {
                const d = Math.round(kmhToPace(p.actualKmh) - kmhToPace(p.setKmh));
                return (
                  <tr key={i} className="border-t border-[var(--line)]">
                    <td className="py-1 font-semibold text-[var(--foreground)]">{rank[i] + 1}</td>
                    <td className="py-1 pr-2 text-[var(--ink-2)]">
                      {fmtPace(p.setKmh)} <span className="block text-xs text-[var(--ink-3)]">{p.setKmh.toFixed(1).replace(".", ",")} km/h</span>
                    </td>
                    <td className="py-1 pr-2 font-semibold text-[var(--foreground)]">
                      {fmtPace(p.actualKmh)}{" "}
                      <span className="block text-xs font-normal text-[var(--ink-3)]">{p.actualKmh.toFixed(1).replace(".", ",")} km/h</span>
                    </td>
                    <td className="py-1 text-right text-[var(--ink-2)]">
                      {d === 0 ? "±0 s/km" : `${d > 0 ? "+" : "−"}${Math.abs(d)} s/km`}
                    </td>
                  </tr>
                );
              })}
          </tbody>
        </table>
      )}
      <figcaption className="text-xs text-[var(--ink-3)]">
        Läs så här: vid 4:00 på bandet ligger linjen på {exDiff >= 0 ? "+" : "−"}
        {Math.abs(Math.round(exDiff))} s, alltså springer du {fmtPace(exActual)}/km. Plus betyder att bandet går
        långsammare än det visar. Streckat är linjen förlängd utanför de uppmätta farterna.
      </figcaption>
    </figure>
  );
}
