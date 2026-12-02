import { actualKmh, kmhToPace, type Calibration, type CalibrationPoint } from "@/lib/treadmill";

/* Kalibreringskurvan: hur mycket bandets visade fart skiljer sig från den
 * verkliga, över bandets farter (2026-11-28).
 *
 * Y-axeln är skillnaden i sekunder per km, inte verklig fart mot visad. Ett
 * band som går 3 % fel ligger annars som en linje nästan exakt på
 * diagonalen, och felet syns inte. Uppåt = bandet går långsammare än det
 * visar. Prickarna är de uppmätta farterna, linjen kalibreringen. */

const W = 340;
const H = 190;
// Plats överst för axelns rubrik, och till vänster för "+15 s".
const PAD = { l: 38, r: 12, t: 26, b: 30 };
const X_MIN = 10.5; // km/h, 5:43/km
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
  // Plats ovanför och under prickarna för siffrorna (bandet → mätt).
  if (pts.length > 1) {
    const highest = Math.max(...pts.map((p) => p[1]));
    const needUp = (yMax - yMin) * 0.3;
    if (yMax - highest < needUp) yMax = Math.ceil(highest + needUp);
  }
  if (pts.length > 0) {
    const lowest = Math.min(...pts.map((p) => p[1]));
    const need = (yMax - yMin) * 0.45;
    if (lowest - yMin < need) yMin = Math.floor(lowest - need);
  }
  const x = (k: number) => PAD.l + ((k - X_MIN) / (X_MAX - X_MIN)) * (W - PAD.l - PAD.r);
  const y = (d: number) => PAD.t + ((yMax - d) / (yMax - yMin)) * (H - PAD.t - PAD.b);
  // Högst sex rader: steget väljs efter hur stort spannet är.
  const step = [1, 2, 5, 10, 20, 50].find((st) => (yMax - yMin) / st <= 6) ?? 100;
  const yTicks: number[] = [];
  for (let v = Math.ceil(yMin / step) * step; v <= yMax; v += step) yTicks.push(v);
  const exActual = actualKmh(empty, 15);
  const exDiff = kmhToPace(exActual) - 240;
  const xTicks = [12, 13.33, 15, 17.14, 20, 24]; // 5:00 4:30 4:00 3:30 3:00 2:30

  return (
    <figure className="flex flex-col gap-1">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full text-[var(--ink-3)]" role="img" aria-label="Skillnaden mellan bandets visade och verkliga fart, i sekunder per kilometer">
        {yTicks.map((v) => (
          <g key={v}>
            <line x1={PAD.l} x2={W - PAD.r} y1={y(v)} y2={y(v)} stroke="var(--line)" strokeDasharray={v === 0 ? "4 3" : undefined} strokeWidth={v === 0 ? 1.2 : 1} />
            <text x={PAD.l - 5} y={y(v) + 3} textAnchor="end" fontSize={9} fill="currentColor">
              {v > 0 ? `+${v} s` : v < 0 ? `−${-v} s` : "0"}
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
        <text x={x(X_MIN) + 2} y={y(0) - 4} fontSize={9} fill="currentColor">
          rätt fart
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
        {/* Vad bandet visade och vad mätningen gav, vid varje prick
            (2026-12-01, begärt). Under pricken, där linjen inte går. */}
        {points.map((p, i) => {
          const cx = x(p.setKmh);
          const cy = y(pts[i][1]);
          const anchor = cx > W - PAD.r - 30 ? "end" : cx < PAD.l + 30 ? "start" : "middle";
          // Varannan ovanför pricken, så att grannarnas siffror inte krockar.
          const above = i % 2 === 1;
          return (
            <text
              key={i}
              x={cx}
              y={above ? cy - 20 : cy + 15}
              textAnchor={anchor}
              fontSize={8.5}
              className="tabular"
              fill="currentColor"
              stroke="var(--surface)"
              strokeWidth={3}
              paintOrder="stroke"
            >
              <tspan x={cx}>bandet {fmtPace(p.setKmh)} · {p.setKmh.toFixed(1).replace(".", ",")} km/h</tspan>
              <tspan x={cx} dy={10} fill="var(--foreground)" fontWeight={600}>
                mätt {fmtPace(p.actualKmh)} · {p.actualKmh.toFixed(1).replace(".", ",")} km/h
              </tspan>
            </text>
          );
        })}
      </svg>
      <figcaption className="text-xs text-[var(--ink-3)]">
        Läs så här: vid 4:00 på bandet ligger linjen på {exDiff >= 0 ? "+" : "−"}
        {Math.abs(Math.round(exDiff))} s, alltså springer du {fmtPace(exActual)}/km. Vid varje prick står vad bandet
        visade och vad mätningen gav. Streckat är linjen förlängd utanför de uppmätta farterna.
      </figcaption>
    </figure>
  );
}
