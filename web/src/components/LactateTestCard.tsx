import { LactateTestChart } from "@/components/LactateTestChart";
import { DeleteLactateTest } from "@/components/DeleteLactateTest";
import { ThresholdPanel, type ActiveStatus } from "@/components/ThresholdPanel";
import { suggestThresholds } from "@/lib/lactate-thresholds";
import { chartInput, KIND_LABELS, SURFACE_LABELS, type LactateTest } from "@/lib/lactate-tests";
import type { LabZoneSet } from "@/lib/zone-sources";
import { formatDateShort } from "@/lib/format";

/* Ett laktattest: stegtest som diagram och tabell, passtest som tabell
 * (2026-11-29). Underlag och mätare står alltid med — ett värde från
 * laboratoriet och ett från gruppens TaiDoc är inte samma skala, och ett
 * band utan mätt fart är inte samma fart som banan. */

const kmh1 = (v: number) => v.toLocaleString("sv-SE", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const mmol = (v: number) => v.toLocaleString("sv-SE", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export function paceOf(k: number): string {
  const s = Math.round(3600 / k);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function testMeta(t: LactateTest): string {
  return [
    `${formatDateShort(t.testedOn)} ${t.testedOn.slice(0, 4)}`,
    SURFACE_LABELS[t.surface] ?? t.surface,
    t.surface === "lopband" && t.inclinePct != null ? (t.inclinePct === 0 ? "ingen lutning" : `${kmh1(t.inclinePct)} % lutning`) : null,
    t.analyzer,
  ]
    .filter(Boolean)
    .join(" · ");
}

export function LactateTestCard({
  test,
  zoneSet,
  canDelete,
  active = null,
  profileMaxHr = null,
  ownZones = null,
}: {
  test: LactateTest;
  zoneSet: LabZoneSet | null;
  canDelete: boolean;
  /** Stegtest som går att tolka här: om det är aktivt, och texten om när
   * dess trösklar gäller. Utan den visas trösklarna bara. */
  active?: { status: ActiveStatus; text: string } | null;
  /** Löparens maxpuls i profilen, för zonförslaget. */
  profileMaxHr?: number | null;
  /** Testets egen zonuppsättning (lactate_tests.zone_set_id), om den finns. */
  ownZones?: LabZoneSet | null;
}) {
  const chart = test.kind === "steg" ? chartInput(test, ownZones ?? zoneSet) : null;
  const hasRpe = test.samples.some((s) => s.rpe != null);
  const hasBelt = test.samples.some((s) => s.beltSpeedKmh != null);
  const thresholds = [
    { l: "Aerob tröskel (LT1)", hr: test.lt1Hr, k: test.lt1SpeedKmh },
    { l: "Anaerob tröskel (LT2)", hr: test.lt2Hr, k: test.lt2SpeedKmh },
  ].filter((t) => t.hr != null || t.k != null);

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-[var(--ink-2)]">
        {testMeta(test)}
        {test.activity ? ` · ${test.activity.name ?? "passet"}` : ""}
      </p>

      {active && test.kind === "steg" && (
        <ThresholdPanel
          testId={test.id}
          testedOnLabel={`${formatDateShort(test.testedOn)} ${test.testedOn.slice(0, 4)}`}
          saved={{ lt1Hr: test.lt1Hr, lt1SpeedKmh: test.lt1SpeedKmh, lt2Hr: test.lt2Hr, lt2SpeedKmh: test.lt2SpeedKmh }}
          suggestion={suggestThresholds(
            test.samples
              .filter((s) => s.speedKmh != null)
              .map((s) => ({ speedKmh: s.speedKmh!, heartRate: s.heartRate, lactateMmol: s.lactateMmol })),
          )}
          status={active.status}
          statusText={active.text}
          savedZones={
            ownZones
              ? { z2Low: ownZones.z2Low, z3Low: ownZones.z3Low, z4Low: ownZones.z4Low, z5Low: ownZones.z5Low, maxHr: ownZones.maxHr }
              : null
          }
          zonesDerived={ownZones ? ownZones.derived : null}
          defaultMaxHr={(() => {
            const top = Math.max(0, profileMaxHr ?? 0, ...test.samples.map((s) => s.heartRate ?? 0));
            return top > 0 ? top : null;
          })()}
        />
      )}

      {!active && thresholds.length > 0 && (
        <div className="grid grid-cols-2 gap-2.5">
          {thresholds.map((t) => (
            <div key={t.l} className="rounded-[14px] border border-[var(--line)] p-3.5">
              <div className="text-xs text-[var(--ink-3)]">{t.l}</div>
              <div className="display tabular text-[1.5rem] font-bold text-[var(--foreground)]">
                {t.hr ?? "–"} <span className="text-sm font-medium text-[var(--ink-2)]">slag/min</span>
              </div>
              {t.k != null && (
                <div className="tabular text-[0.8125rem] text-[var(--ink-3)]">
                  {paceOf(t.k)}/km · {kmh1(t.k)} km/h
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {chart && (
        <p className="max-w-3xl text-sm text-[var(--ink-2)]">
          Stegtest{test.surface === "lopband" ? " på löpband" : ""}: farten ökar varje steg, och puls, laktat och
          ansträngning mäts i slutet av steget.
        </p>
      )}
      {chart && <LactateTestChart set={chart.set} steps={chart.steps} />}

      {!chart && (
        <table className="tabular w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-[var(--ink-3)]">
              <th className="pr-3 pb-1 font-normal">{test.kind === "steg" ? "Steg" : "När"}</th>
              <th className="pr-3 pb-1 font-normal">Fart</th>
              <th className="pr-3 pb-1 font-normal">Puls</th>
              <th className="pr-3 pb-1 font-normal">Laktat</th>
              {hasRpe && <th className="pb-1 font-normal">Borg</th>}
            </tr>
          </thead>
          <tbody>
            {test.samples.map((s) => (
              <tr key={s.seq} className="border-t border-[var(--line)]">
                <td className="py-1.5 pr-3 text-[var(--ink-2)]">{s.label ?? `${s.seq + 1}`}</td>
                <td className="py-1.5 pr-3">
                  {/* Testledarens fart om den angetts, annars klockans
                      (ögonblicksbilden från när testet sparades). */}
                  {s.speedKmh != null
                    ? `${paceOf(s.speedKmh)}/km`
                    : s.garminSpeedKmh != null
                      ? <span className="text-[var(--ink-3)]">{paceOf(s.garminSpeedKmh)}/km</span>
                      : "–"}
                  {s.beltSpeedKmh != null && (
                    <span className="block text-xs text-[var(--ink-3)]">bandet {paceOf(s.beltSpeedKmh)}</span>
                  )}
                </td>
                <td className="py-1.5 pr-3">
                  {s.heartRate ?? (s.garminHeartRate != null ? <span className="text-[var(--ink-3)]">{s.garminHeartRate}</span> : "–")}
                </td>
                <td className="py-1.5 pr-3 font-semibold text-[var(--foreground)]">{mmol(s.lactateMmol)}</td>
                {hasRpe && <td className="py-1.5">{s.rpe ?? "–"}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {test.samples.some((s) => s.garminSpeedKmh != null || s.garminHeartRate != null) && (
        <p className="text-xs text-[var(--ink-3)]">
          Fart och puls i svart är testledarens egna, i grått klockans för samma rep.
        </p>
      )}
      {hasBelt && (
        <p className="text-xs text-[var(--ink-3)]">
          Farten är verklig fart, omräknad med bandet {test.treadmillName ?? ""}s mätning.
        </p>
      )}
      {test.samples.some((s) => s.rpe != null) && (
        <p className="text-xs text-[var(--ink-3)]">Borg (6–20) är självskattad.</p>
      )}
      {test.note && <p className="text-sm text-[var(--ink-2)]">{test.note}</p>}

      {canDelete && (
        <DeleteLactateTest id={test.id} />
      )}
    </div>
  );
}

export { KIND_LABELS };
