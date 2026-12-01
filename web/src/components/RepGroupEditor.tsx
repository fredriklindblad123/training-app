/* K1 (docs/tranarperspektiv.md): en rad per repgrupp — "antal × distans @
 * pace, vila". Delas mellan dagvyns planerade pass (planned_rep_groups) och
 * veckomallarnas passrader (template_rep_groups): tabellerna har identisk
 * form (se supabase/migrations/20260801100000_planned_rep_groups.sql), och
 * skillnaden mellan de två sidorna är bara vilket kolumnnamn den nya raden
 * ska peka med (`parentIdField`) och vilka server actions som ska köras —
 * själva formuläret är annars identiskt.
 *
 * Ingen "use client" — det här är vanliga <form action={...}>, precis som
 * resten av planerings-UI:t. Ta bort/spara är två submit-knappar i SAMMA
 * formulär (React 19: en <button formAction={...}> kan peka på en annan
 * server action än <form>s egen), så en rad slipper vara två separata
 * formulär bara för att den har två knappar.
 *
 * Medvetet inga fält för target_hr_low/high i UI:t — se K1 fallgrop 2:
 * pulsstyrning är meningslös tills K8 (tröskeltest) har fyllt i ett
 * personligt tröskelband. Kolumnerna finns i databasen för den dagen, men
 * ska inte visas som ett huvudspår förrän det finns ett facit att styra mot.
 */
import { kmhToPace, paceToKmh, setKmhFor, type Calibration } from "@/lib/treadmill";

import { fieldClass, smallButtonClass } from "@/components/ui/controls";

const smallInput =
  `${fieldClass} px-1.5 text-xs`;

export type RepGroupRow = {
  id: string;
  sort_order: number;
  reps: number;
  distance_meters: number | null;
  duration_seconds: number | null;
  target_pace_seconds_per_km: number | null;
  recovery_seconds: number | null;
  recovery_kind: string | null;
  note: string | null;
};

/** Vad bandet ska ställas på för en grupps fart. */
function BeltSetting({ calibration, pace }: { calibration: Calibration; pace: number }) {
  const set = setKmhFor(calibration, paceToKmh(pace));
  const s = Math.round(kmhToPace(set));
  return (
    <span
      className="tabular self-center rounded-md bg-[var(--surface-raised)] px-2 py-1 text-xs font-semibold text-[var(--foreground)]"
      title="Vad bandet ska ställas på för gruppens fart, enligt bandets mätning"
    >
      bandet {set.toFixed(1).replace(".", ",")} km/h · {Math.floor(s / 60)}:{String(s % 60).padStart(2, "0")}
    </span>
  );
}

/** Fälten för en repgrupp, med etikett över varje fält (2026-12-01, begärt:
 * "ibland blir rutorna för små, allt syns inte"). Två kolumner på telefon,
 * fyra på bred skärm. Farten är ett fält, "3:40". */
function GroupFields({ g, noRest = false }: { g: Partial<RepGroupRow>; noRest?: boolean }) {
  const label = "flex min-w-0 flex-col gap-1 text-xs text-[var(--ink-3)]";
  const field = `${smallInput} w-full min-w-0`;
  const pace = g.target_pace_seconds_per_km
    ? `${Math.floor(g.target_pace_seconds_per_km / 60)}:${String(Math.round(g.target_pace_seconds_per_km % 60)).padStart(2, "0")}`
    : "";
  return (
    <div className="grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-4">
      <label className={label}>
        Antal
        <input type="number" min="1" name="reps" defaultValue={g.reps ?? 1} className={field} />
      </label>
      <label className={label}>
        Distans (m)
        <input type="number" min="0" name="distance_meters" defaultValue={g.distance_meters ?? ""} className={field} />
      </label>
      <label className={label}>
        eller tid (min)
        <input
          type="number"
          min="0"
          step="0.5"
          name="duration_minutes"
          defaultValue={g.duration_seconds != null ? g.duration_seconds / 60 : ""}
          className={field}
        />
      </label>
      <label className={label}>
        Fart
        <input type="text" inputMode="decimal" name="pace" defaultValue={pace} placeholder="3:40 el. 16,4" className={field} />
      </label>
      {/* Ett stegtest har ingen vila mellan stegen (2026-12-01, begärt). */}
      {!noRest && (<>
      <label className={label}>
        Vila (min)
        <input
          type="number"
          min="0"
          step="0.5"
          name="recovery_minutes"
          defaultValue={g.recovery_seconds != null ? g.recovery_seconds / 60 : ""}
          className={field}
        />
      </label>
      <label className={label}>
        Vilan
        <select name="recovery_kind" defaultValue={g.recovery_kind ?? ""} className={field}>
          <option value="">–</option>
          <option value="jogg">jogg</option>
          <option value="stående">stående</option>
          <option value="gång">gång</option>
        </select>
      </label>
      </>)}
      <label className={`${label} col-span-2`}>
        Anteckning
        <input name="note" defaultValue={g.note ?? ""} className={field} />
      </label>
    </div>
  );
}

/** "1 × 4 min i 3:35/km · 16,7 km/h" — gruppens rubrik, farten i båda
 * enheterna (2026-12-01, begärt). */
function groupTitle(g: RepGroupRow): string {
  const what =
    g.distance_meters && g.distance_meters > 0
      ? `${g.distance_meters} m`
      : g.duration_seconds
        ? `${String(Math.round((g.duration_seconds / 60) * 10) / 10).replace(".", ",")} min`
        : "";
  const pace = g.target_pace_seconds_per_km
    ? ` i ${Math.floor(g.target_pace_seconds_per_km / 60)}:${String(Math.round(g.target_pace_seconds_per_km % 60)).padStart(2, "0")}/km · ${paceToKmh(g.target_pace_seconds_per_km).toFixed(1).replace(".", ",")} km/h`
    : "";
  return `${g.reps} × ${what}${pace}`.trim();
}

export function RepGroupEditor({
  groups,
  parentIdField,
  parentId,
  addAction,
  updateAction,
  deleteAction,
  belt = null,
  noRest = false,
}: {
  /** Laktattestets steg: inga vilofält. */
  noRest?: boolean;
  /** Passets mätta löpband (2026-11-30, begärt): varje grupps fart räknas
   * om till vad bandet ska ställas på. */
  belt?: { name: string; calibration: Calibration } | null;
  groups: RepGroupRow[];
  /** "planned_workout_id" i dagvyn, "template_item_id" i veckomallarna. */
  parentIdField: "planned_workout_id" | "template_item_id";
  parentId: string;
  addAction: (formData: FormData) => void;
  updateAction: (formData: FormData) => void;
  deleteAction: (formData: FormData) => void;
}) {
  const sorted = [...groups].sort((a, b) => a.sort_order - b.sort_order);

  return (
    <div className="flex flex-col gap-2.5">
      {sorted.map((g, gi) => (
        <form key={g.id} action={updateAction} className="flex flex-col gap-2.5 rounded-[10px] border border-[var(--line)] p-3">
          <input type="hidden" name="id" value={g.id} />
          <input type="hidden" name={parentIdField} value={parentId} />
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="text-sm font-semibold text-[var(--foreground)]">
              Grupp {gi + 1} <span className="font-normal text-[var(--ink-2)]">· {groupTitle(g)}</span>
            </span>
            {belt && g.target_pace_seconds_per_km ? (
              <BeltSetting calibration={belt.calibration} pace={g.target_pace_seconds_per_km} />
            ) : null}
          </div>
          <GroupFields g={g} noRest={noRest} />
          <div className="flex items-center gap-3">
            <button type="submit" className={smallButtonClass}>
              Spara
            </button>
            <button
              type="submit"
              formAction={deleteAction}
              className="text-xs text-[var(--ink-3)] hover:text-red-600 dark:hover:text-red-400"
            >
              Ta bort gruppen
            </button>
          </div>
        </form>
      ))}

      <form action={addAction} className="flex flex-col gap-2.5 rounded-[10px] border border-dashed border-[var(--line)] p-3">
        <input type="hidden" name={parentIdField} value={parentId} />
        <span className="text-sm font-semibold text-[var(--foreground)]">Ny grupp</span>
        <GroupFields g={{}} noRest={noRest} />
        <button type="submit" className={`${smallButtonClass} self-start`}>
          Lägg till grupp
        </button>
      </form>
    </div>
  );
}
