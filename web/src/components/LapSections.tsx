import { formatDuration, formatKm, formatLapTime, formatPace } from "@/lib/format";
import { CATEGORY_LABELS, type ActivityCategory } from "@/lib/categories";
import { qualityRange, SPLIT_CATEGORIES } from "@/lib/quality-split";
import { LapLactateEditor } from "@/components/LapLactateEditor";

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
  activity_type?: string | null;
  /** Laktat från passet, per repnummer (LapLactateEditor). */
  lactate?: {
    surface: string;
    analyzer: string;
    /** Per klockans varv (split_index); äldre stick utan varv per repnummer. */
    bySplit: Record<number, LapLactateValue>;
    byRep: Record<number, LapLactateValue>;
  } | null;
};

const th = "pr-3 font-normal";

function paceText(meters: number, seconds: number): string {
  if (!(meters > 0) || !(seconds > 0)) return "–";
  const p = seconds / (meters / 1000);
  // En vila där man stått still ger fart som 57:57/km — ett tal utan mening.
  return p <= 900 ? formatPace(p) : "–";
}

/** Testledarens värden för ett stick. speedKmh/heartRate = egna, null = inget angett. */
export type LapLactateValue = { mmol: number; rpe: number | null; speedKmh: number | null; heartRate: number | null };

type RowInfo = { s: MergedSplitRow; edge: string | null; repNr: number; hrEnd: number | null };

/* Varven kommer färdigt hopslagna från merged_splits: klockan delar en
 * repetition mitt itu vid varje kilometer, och regeln för det står i
 * migrationen merged_splits_single_source. Uppvärmning och nerjogg inom en
 * aktivitet (varv före första och efter sista varvet i tröskelfart,
 * lib/quality-split.ts) märks som det. */
function analyze(a: LapActivity, floor: number | null): RowInfo[] {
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
  return rows.map((s, i) => {
    // Repnummer räknas bara på rep, inte på vilor och kantvarv.
    const repNr = rows.slice(0, i + 1).filter((x, j) => !x.is_rest && !edges[j]).length;
    /* Slutpuls: pulsen i slutet av repet, samma mått som tröskelväxeln på
       Form. Ett sammanslaget rep är klockans varv i följd fram till nästa
       rad, så slutpulsen är det sista av dem. Bara för rep. */
    const nextStart = rows[i + 1]?.split_index ?? Number.POSITIVE_INFINITY;
    const lastLap = a.laps
      .filter((l) => l.split_index >= s.split_index && l.split_index < nextStart)
      .sort((x, y) => y.split_index - x.split_index)[0];
    const hrEnd = !s.is_rest && !edges[i] && lastLap?.hr_end != null ? Math.round(Number(lastLap.hr_end)) : null;
    return { s, edge: edges[i], repNr, hrEnd };
  });
}

const mmol = (v: number) => v.toLocaleString("sv-SE", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export function LapSections({ activities, floor }: { activities: LapActivity[]; floor: number | null }) {
  const ordered = [...activities].sort((a, b) => a.start_time.localeCompare(b.start_time));
  return (
    <div className="flex flex-col gap-4">
      {ordered.map((a) => {
        const info = analyze(a, floor);
        const lac = a.lactate ?? null;
        const reps = info.filter((r) => !r.s.is_rest && !r.edge);
        const valueFor = (r: RowInfo) => lac?.bySplit[r.s.split_index] ?? lac?.byRep[r.repNr];
        // Kolumnen "Testet" bara när testledaren angett egen fart eller puls.
        const manual = reps.some((r) => {
          const v = valueFor(r);
          return v != null && (v.speedKmh != null || v.heartRate != null);
        });
        return (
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
            {/* Med laktatkolumnerna blir tabellen bredare än en telefon; den
                rullar då i sidled inom sig själv, inte hela sidan. */}
            <div className="overflow-x-auto">
              <table className="tabular w-full text-xs">
                <thead>
                  <tr className="text-left text-[var(--ink-3)]">
                    <th className={th}>#</th>
                    <th className={th}>Distans</th>
                    <th className={th}>Tid</th>
                    <th className={th}>Fart</th>
                    <th className={th}>Snittpuls</th>
                    <th className={lac ? th : "font-normal"}>Slutpuls</th>
                    {manual && <th className={th}>Testet</th>}
                    {lac && <th className={th}>Laktat</th>}
                    {lac && <th className="font-normal">Borg</th>}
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
                    info.map(({ s, edge, repNr, hrEnd }) => {
                      const dist = s.distance_meters ?? 0;
                      const dur = s.duration_seconds ?? 0;
                      const l = !s.is_rest && !edge ? valueFor({ s, edge, repNr, hrEnd }) : undefined;
                      return (
                        <tr
                          key={s.split_index}
                          className={`border-t border-[var(--line)] ${s.is_rest || edge ? "text-[var(--ink-3)]" : ""}`}
                        >
                          <td className="py-1 pr-3">{edge ?? (s.is_rest ? "vila" : repNr)}</td>
                          <td className="pr-3">{formatKm(dist)}</td>
                          <td className="pr-3">{formatLapTime(dur)}</td>
                          <td className="pr-3">{paceText(dist, dur)}</td>
                          <td className="pr-3">{s.avg_hr ? Math.round(s.avg_hr) : "–"}</td>
                          <td className={`${lac ? "pr-3" : ""} ${hrEnd != null ? "font-semibold text-[var(--foreground)]" : ""}`}>
                            {hrEnd ?? "–"}
                          </td>
                          {manual && (
                            <td className="pr-3 whitespace-nowrap">
                              {l && (l.speedKmh != null || l.heartRate != null)
                                ? [l.speedKmh != null ? paceText(1000, 3600 / l.speedKmh).replace(" /km", "") : null, l.heartRate]
                                    .filter((x) => x != null)
                                    .join(" · ")
                                : ""}
                            </td>
                          )}
                          {lac && (
                            <td className={`pr-3 ${l ? "font-semibold text-[var(--foreground)]" : ""}`}>
                              {l ? mmol(l.mmol) : ""}
                            </td>
                          )}
                          {lac && <td>{l?.rpe ?? ""}</td>}
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            {lac && (
              <p className="text-xs text-[var(--ink-3)]">
                Laktat i mmol/l, {lac.analyzer}. Borg är självskattad.
                {manual ? " Testet: fart och puls som testledaren angav; övriga kolumner är klockans." : ""}
              </p>
            )}
            {reps.length > 0 && (
              <LapLactateEditor
                activityId={a.id}
                hasTest={lac != null}
                defaultSurface={(lac?.surface as "lopband" | "bana_ute" | "bana_inne" | "vag" | undefined) ?? (a.activity_type === "treadmill_running" ? "lopband" : "bana_ute")}
                defaultAnalyzer={lac?.analyzer ?? null}
                reps={reps.map((r) => {
                  const d = r.s.distance_meters ?? 0;
                  const t = r.s.duration_seconds ?? 0;
                  const x = valueFor(r);
                  return {
                    rep: r.repNr,
                    splitIndex: r.s.split_index,
                    garminPace: d > 0 && t > 0 ? t / (d / 1000) : null,
                    garminHr: r.hrEnd,
                    garminDuration: t || null,
                    pace: x?.speedKmh ? 3600 / x.speedKmh : null,
                    hr: x?.heartRate ?? null,
                    lactate: x?.mmol ?? null,
                    rpe: x?.rpe ?? null,
                  };
                })}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}
