import { formatDuration, formatKm, formatPace } from "@/lib/format";
import { CATEGORY_LABELS, type ActivityCategory } from "@/lib/categories";
import { qualityRange, SPLIT_CATEGORIES } from "@/lib/quality-split";

/* Varvtabellen för en dag (2026-11-29): en sektion per aktivitet i
 * tidsordning — uppvärmning, passet, nerjogg — med samma tabell i dagvyn
 * och på Idag (begärt: "visa varvtabellen på samma sätt").
 *
 * En aktivitet utan varv (uppvärmning och nerjogg som egna aktiviteter, på
 * band 28/11) får en egen sektion med en rad, precis som en uppvärmning med
 * varv fick 21/11. Förut hamnade den antingen utanför tabellen eller inte
 * alls, och ordningen följde inte passet. */

export type MergedSplitRow = {
  activity_id: string;
  split_index: number;
  parts: number;
  is_rest: boolean;
  distance_meters: number | null;
  duration_seconds: number | null;
  avg_hr: number | null;
};

export type LapActivity = {
  id: string;
  name: string | null;
  category: string | null;
  start_time: string;
  distance_meters: number | null;
  duration_seconds: number | null;
  avg_hr: number | null;
  /** Klockans egna varv, för slutpulsen. */
  laps: { split_index: number; hr_end: number | null }[];
  /** Hopslagna varv (merged_splits). Tomt = aktiviteten saknar varv. */
  merged: MergedSplitRow[];
  /** "Intervaller 8,3 km · distans … 5,0 km" för passets huvudaktivitet. */
  splitNote: string | null;
};

const th = "pr-3 font-normal";

function paceText(meters: number, seconds: number): string {
  if (!(meters > 0) || !(seconds > 0)) return "–";
  const p = seconds / (meters / 1000);
  // En vila där man stått still ger fart som 57:57/km — ett tal utan mening.
  return p <= 900 ? formatPace(p) : "–";
}

export function LapSections({ activities, floor }: { activities: LapActivity[]; floor: number | null }) {
  const ordered = [...activities].sort((a, b) => a.start_time.localeCompare(b.start_time));
  return (
    <div className="flex flex-col gap-4">
      {ordered.map((a) => (
        <div key={a.id} className="flex flex-col gap-1.5 text-sm">
          <span className="font-medium text-[var(--foreground)]">
            {(a.name ?? "Pass").trim()}
            {a.merged.length === 0 && a.category ? (
              <span className="font-normal text-[var(--ink-3)]">
                {" "}
                · {CATEGORY_LABELS[a.category as ActivityCategory] ?? a.category}
              </span>
            ) : null}
          </span>
          {a.splitNote && <p className="text-xs text-[var(--ink-2)]">{a.splitNote}</p>}
          <table className="tabular w-full text-xs">
            <thead>
              <tr className="text-left text-[var(--ink-3)]">
                <th className={th}>#</th>
                <th className={th}>Distans</th>
                <th className={th}>Tid</th>
                <th className={th}>Fart</th>
                <th className={th}>Snittpuls</th>
                <th className="font-normal">Slutpuls</th>
              </tr>
            </thead>
            <tbody>
              {a.merged.length === 0 ? (
                <tr className="border-t border-[var(--line)] text-[var(--ink-2)]">
                  <td className="py-1 pr-3">hela</td>
                  <td className="pr-3">{formatKm(a.distance_meters ?? 0)}</td>
                  <td className="pr-3">{formatDuration(a.duration_seconds ?? 0)}</td>
                  <td className="pr-3">{paceText(a.distance_meters ?? 0, a.duration_seconds ?? 0)}</td>
                  <td className="pr-3">{a.avg_hr ? Math.round(a.avg_hr) : "–"}</td>
                  <td>–</td>
                </tr>
              ) : (
                <Rows a={a} floor={floor} />
              )}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}

/* Varven kommer färdigt hopslagna från merged_splits: klockan delar en
 * repetition mitt itu vid varje kilometer, och regeln för det står i
 * migrationen merged_splits_single_source. Uppvärmning och nerjogg inom en
 * aktivitet (varv före första och efter sista varvet i tröskelfart,
 * lib/quality-split.ts) märks som det. */
function Rows({ a, floor }: { a: LapActivity; floor: number | null }) {
  const rows = a.merged;
  const range =
    floor != null && SPLIT_CATEGORIES.has(a.category ?? "")
      ? qualityRange(
          rows.map((r) => ({ isRest: r.is_rest, meters: r.distance_meters, seconds: r.duration_seconds })),
          floor,
        )
      : null;
  const edges = rows.map((s, i) =>
    range == null ? null : i < range.first ? "uppvärmning" : i > range.last && !s.is_rest ? "nerjogg" : null,
  );
  // Repnummer i förväg: räknas bara på rep, inte på vilor och kantvarv.
  const repNrs = rows.map((s, i) => rows.slice(0, i + 1).filter((x, j) => !x.is_rest && !edges[j]).length);
  return (
    <>
      {rows.map((s, i) => {
        const edge = edges[i];
        const repNr = repNrs[i];
        const dist = s.distance_meters ?? 0;
        const dur = s.duration_seconds ?? 0;
        /* Slutpuls: pulsen i slutet av repet, samma mått som tröskelväxeln
           på Form. Ett sammanslaget rep är klockans varv i följd fram till
           nästa rad, så slutpulsen är det sista av dem. Bara för rep. */
        const nextStart = rows[i + 1]?.split_index ?? Number.POSITIVE_INFINITY;
        const lastLap = a.laps
          .filter((l) => l.split_index >= s.split_index && l.split_index < nextStart)
          .sort((x, y) => y.split_index - x.split_index)[0];
        const hrEnd = !s.is_rest && !edge && lastLap?.hr_end != null ? Math.round(Number(lastLap.hr_end)) : null;
        return (
          <tr
            key={s.split_index}
            className={`border-t border-[var(--line)] ${s.is_rest || edge ? "text-[var(--ink-3)]" : ""}`}
          >
            <td className="py-1 pr-3">{edge ?? (s.is_rest ? "vila" : repNr)}</td>
            <td className="pr-3">{formatKm(dist)}</td>
            <td className="pr-3">{formatDuration(dur)}</td>
            <td className="pr-3">{paceText(dist, dur)}</td>
            <td className="pr-3">{s.avg_hr ? Math.round(s.avg_hr) : "–"}</td>
            <td className={hrEnd != null ? "font-semibold text-[var(--foreground)]" : ""}>{hrEnd ?? "–"}</td>
          </tr>
        );
      })}
    </>
  );
}
