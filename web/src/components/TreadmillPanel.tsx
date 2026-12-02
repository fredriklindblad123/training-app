"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CalibrationCurve } from "@/components/CalibrationCurve";
import { TreadmillCalibrator, deviationText, kmhLabel, pace } from "@/components/TreadmillCalibrator";
import { buttonClass, smallButtonClass } from "@/components/ui/controls";
import { actualKmh, calibrationProblem, inferUnit, paceToKmh, setKmhFor, uncoveredTargets, type Calibration, type CalibrationPoint } from "@/lib/treadmill";
import { deleteTreadmill } from "@/app/(app)/lopband/actions";
import { BandPhotoButton } from "@/components/BandPhoto";
import { formatDateShort } from "@/lib/format";

export type BandView = {
  id: string;
  name: string;
  beltLengthCm: number;
  /** Den inloggade skapade bandet och kan ta bort det och byta bild. */
  mine: boolean;
  photoUrl: string | null;
  calibration: {
    id: string;
    measuredOn: string;
    calibration: Calibration;
    points: CalibrationPoint[];
    mine: boolean;
  } | null;
};

/* Farterna i omräkningstabellen, min/km: 6:00–3:00, från laktattestets
 * första steg (10 km/h) till tävlingsfart (2026-12-02). En fart mer än
 * 0,5 km/h utanför de mätta är linjen förlängd, och markeras så. */
const TABLE_PACES = [360, 330, 300, 270, 240, 225, 210, 195, 180];

type Open =
  | null
  | { kind: "new" }
  | { kind: "again"; band: BandView }
  | { kind: "loaded"; band: BandView }
  | { kind: "add"; band: BandView };

export function TreadmillPanel({ bands, isCoach }: { bands: BandView[]; isCoach: boolean }) {
  const router = useRouter();
  // Stängd från början: mätningen läser sitt utkast ur telefonen när den
  // öppnas, och det går bara i webbläsaren, inte i serverns förrendering.
  const [open, setOpen] = useState<Open>(null);
  const ordered = bands;

  return (
    <div className="flex flex-col gap-4">
      {open && (
        <TreadmillCalibrator
          key={open.kind + ("band" in open ? open.band.id : "")}
          onClose={() => setOpen(null)}
          mode={
            open.kind === "new"
              ? { kind: "new" }
              : open.kind === "again"
                ? { kind: "again", treadmillId: open.band.id, name: open.band.name, beltLengthCm: open.band.beltLengthCm }
                : open.kind === "add"
                  ? {
                      kind: "add",
                      treadmillId: open.band.id,
                      name: open.band.name,
                      beltLengthCm: open.band.beltLengthCm,
                      existing: open.band.calibration!.points,
                    }
                  : { kind: "loaded", calibrationId: open.band.calibration!.id, name: open.band.name, beltLengthCm: open.band.beltLengthCm }
          }
        />
      )}
      {!open && (
        <button type="button" className={buttonClass} onClick={() => setOpen({ kind: "new" })}>
          Mät ett nytt band
        </button>
      )}

      {ordered.map((b) => {
        const c = b.calibration?.calibration ?? null;
        return (
          <article key={b.id} className="flex flex-col gap-3 rounded-[14px] border border-[var(--line)] p-4">
            <h3 className="display text-lg font-semibold text-[var(--foreground)]">{b.name}</h3>
            {b.photoUrl && (
              // eslint-disable-next-line @next/next/no-img-element -- tillfällig länk ur privat bucket
              <img src={b.photoUrl} alt={`Bild på ${b.name}`} className="max-h-64 w-full rounded-[10px] object-cover" />
            )}
            {b.calibration && c && calibrationProblem(c) ? (
              /* En felmätning (före rimlighetskontrollen) ska inte stå som en
                 tabell att ställa bandet efter. */
              <p className="text-sm text-[var(--ink-2)]">
                Mätningen {formatDateShort(b.calibration.measuredOn)} går inte att använda: {calibrationProblem(c)} Mät bandet
                igen.
              </p>
            ) : b.calibration && c ? (
              <>
                <p className="text-sm text-[var(--ink-2)]">
                  {deviationText(actualKmh({ ...c, loadedFactor: null }, 15), 15)} Mätt {formatDateShort(b.calibration.measuredOn)},{" "}
                  {b.calibration.points.length} {b.calibration.points.length === 1 ? "fart" : "farter"}, bandet {b.beltLengthCm.toLocaleString("sv-SE")} cm.
                </p>
                <p className="text-xs text-[var(--ink-3)]">
                  {c.loadedFactor != null
                    ? `Med löpare på bandet går det ${kmhLabel(Math.abs(1 - c.loadedFactor) * 100)} % ${c.loadedFactor < 1 ? "långsammare" : "fortare"} än tomt. Tabellen räknar med löpare.`
                    : "Mätt på tomt band. Med en löpare på bandet går det oftast lite långsammare, och det är inte med i tabellen."}
                </p>
                <CalibrationCurve calibration={c} points={b.calibration.points} />
                <table className="tabular w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-[var(--ink-3)]">
                      <th className="w-[22%] pr-3 pb-1 align-bottom font-normal">Fart</th>
                      <th className="w-[30%] pr-3 pb-1 align-bottom font-normal">Bandet visar den: du springer</th>
                      <th className="pb-1 align-bottom font-normal">Du vill springa den: ställ in</th>
                    </tr>
                  </thead>
                  <tbody>
                    {TABLE_PACES.map((p) => {
                      const k = paceToKmh(p);
                      const set = setKmhFor(c, k);
                      const sets = b.calibration!.points.map((x) => x.setKmh);
                      const outside = k < Math.min(...sets) - 0.5 || k > Math.max(...sets) + 0.5;
                      return (
                        <tr key={p} className={`border-t border-[var(--line)] ${outside ? "opacity-60" : ""}`}>
                          <td className="py-1.5 pr-3 font-semibold text-[var(--foreground)]">
                            {pace(k)}{" "}
                            <span className="block text-xs font-normal text-[var(--ink-3)]">
                              {kmhLabel(k)} km/h{outside ? " · ej mätt" : ""}
                            </span>
                          </td>
                          <td className="py-1.5 pr-3 text-[var(--ink-2)]">
                            {pace(actualKmh(c, k))} <span className="block text-xs text-[var(--ink-3)]">{kmhLabel(actualKmh(c, k))} km/h</span>
                          </td>
                          <td className="py-1.5 text-[var(--ink-2)]">
                            {pace(set)} <span className="block text-xs text-[var(--ink-3)]">{kmhLabel(set)} km/h</span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </>
            ) : (
              <p className="text-sm text-[var(--ink-2)]">Inte mätt än.</p>
            )}
            <div className="flex flex-wrap gap-2">
              <button type="button" className={smallButtonClass} onClick={() => setOpen({ kind: "again", band: b })}>
                {b.calibration ? "Mät igen" : "Mät"}
              </button>
              {b.calibration && c && !calibrationProblem(c) && uncoveredTargets(b.calibration.points, inferUnit(b.calibration.points)).length > 0 && (
                <button type="button" className={smallButtonClass} onClick={() => setOpen({ kind: "add", band: b })}>
                  Lägg till farter
                </button>
              )}
              {b.calibration?.mine && (
                <button type="button" className={smallButtonClass} onClick={() => setOpen({ kind: "loaded", band: b })}>
                  {c?.loadedFactor != null ? "Kontrollmät med löpare igen" : "Kontrollmät med löpare"}
                </button>
              )}
              {(b.mine || isCoach) && <BandPhotoButton treadmillId={b.id} hasPhoto={b.photoUrl != null} />}
              {(b.mine || isCoach) && (
                <button
                  type="button"
                  className={smallButtonClass}
                  onClick={async () => {
                    if (!window.confirm(`Ta bort ${b.name} med alla mätningar? Det går inte att ångra.`)) return;
                    const res = await deleteTreadmill(b.id);
                    if (!res.ok) window.alert(res.error);
                    else router.refresh();
                  }}
                >
                  Ta bort bandet
                </button>
              )}
            </div>
          </article>
        );
      })}
    </div>
  );
}
