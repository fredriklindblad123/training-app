"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { buttonClass, fieldClass, primaryButtonClass } from "@/components/ui/controls";
import { saveTestThresholds } from "@/app/(app)/laktat/actions";
import { SUGGESTION_METHOD, type ThresholdSuggestion } from "@/lib/lactate-thresholds";
import { parseBeltSpeed } from "@/lib/treadmill";
import {
  Z2_BELOW_LT1,
  Z4_BELOW_LT2,
  Z5_ABOVE_LT2,
  zonesFromThresholds,
  type ZoneBounds,
} from "@/lib/zones-from-thresholds";

/* Ett stegtests trösklar och om testet är aktivt (2026-12-15, begärt).
 *
 * Appen föreslår LT1 och LT2 ur kurvan (lib/lactate-thresholds.ts); den som
 * tolkar testet justerar och sparar. Ett aktivt test gäller från sitt datum
 * och framåt, aldrig bakåt (lib/threshold-history.ts) — det står utskrivet
 * vid knappen, så att ingen gör ett gammalt test aktivt i tron att det bara
 * gäller nu. */

const kmh1 = (v: number) => v.toFixed(1).replace(".", ",");
const pace = (k: number) => {
  const s = Math.round(3600 / k);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

export type ActiveStatus =
  | { kind: "inactive" }
  /** to: sista dagen, när ett nyare aktivt test tar över; first: äldsta aktiva testet. */
  | { kind: "active"; from: string; to: string | null; nextLabel: string | null; first: boolean };

export function ThresholdPanel({
  testId,
  testedOnLabel,
  saved,
  suggestion,
  status,
  statusText,
  savedZones,
  zonesDerived,
  defaultMaxHr,
}: {
  testId: string;
  testedOnLabel: string;
  saved: { lt1Hr: number | null; lt1SpeedKmh: number | null; lt2Hr: number | null; lt2SpeedKmh: number | null };
  suggestion: ThresholdSuggestion;
  status: ActiveStatus;
  statusText: string;
  /** Testets sparade zonuppsättning, om den finns. */
  savedZones: ZoneBounds | null;
  /** true: appen räknade fram zonerna; false: inskrivna ur en laboratorierapport. */
  zonesDerived: boolean | null;
  /** Maxpuls att föreslå: profilens eller testets högsta, det högre. */
  defaultMaxHr: number | null;
}) {
  const router = useRouter();
  const hasSaved = saved.lt1Hr != null || saved.lt2Hr != null;
  // Utan sparade trösklar fylls förslaget i direkt: det är det man justerar från.
  const initial = hasSaved
    ? saved
    : {
        lt1Hr: suggestion.lt1?.heartRate ?? null,
        lt1SpeedKmh: suggestion.lt1?.speedKmh ?? null,
        lt2Hr: suggestion.lt2?.heartRate ?? null,
        lt2SpeedKmh: suggestion.lt2?.speedKmh ?? null,
      };
  const txt = (v: number | null) => (v == null ? "" : String(v));
  const [v, setV] = useState({
    lt1Hr: txt(initial.lt1Hr),
    lt1Speed: initial.lt1SpeedKmh != null ? kmh1(initial.lt1SpeedKmh) : "",
    lt2Hr: txt(initial.lt2Hr),
    lt2Speed: initial.lt2SpeedKmh != null ? kmh1(initial.lt2SpeedKmh) : "",
  });
  /* Zonerna följer trösklarna i fälten tills någon ändrar en zongräns för
     hand; sparade zoner visas som de är. */
  const zTxt = (z: ZoneBounds | null) => ({
    z2: z ? String(z.z2Low) : "",
    z3: z ? String(z.z3Low) : "",
    z4: z ? String(z.z4Low) : "",
    z5: z ? String(z.z5Low) : "",
    max: z?.maxHr != null ? String(z.maxHr) : defaultMaxHr != null ? String(defaultMaxHr) : "",
  });
  const [zEdited, setZEdited] = useState(savedZones != null);
  const [zSaved, setZSaved] = useState(zTxt(savedZones));
  const intOrNull = (x: string) => (x.trim() && Number.isInteger(Number(x.trim())) ? Number(x.trim()) : null);
  const liveZones = (() => {
    const l1 = intOrNull(v.lt1Hr);
    const l2 = intOrNull(v.lt2Hr);
    return l1 != null && l2 != null ? zonesFromThresholds(l1, l2, intOrNull(zSaved.max) ?? defaultMaxHr) : null;
  })();
  const z = zEdited ? zSaved : { ...zTxt(liveZones), max: zSaved.max };
  const setZ = (key: keyof typeof zSaved, val: string) => {
    setZSaved({ ...z, [key]: val });
    if (key !== "max") setZEdited(true);
  };
  const zoneNums: ZoneBounds | null =
    [z.z2, z.z3, z.z4, z.z5].every((x) => intOrNull(x) != null)
      ? { z2Low: intOrNull(z.z2)!, z3Low: intOrNull(z.z3)!, z4Low: intOrNull(z.z4)!, z5Low: intOrNull(z.z5)!, maxHr: intOrNull(z.max) }
      : null;
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const active = status.kind === "active";

  function fillSuggestion() {
    setV({
      lt1Hr: txt(suggestion.lt1?.heartRate ?? null),
      lt1Speed: suggestion.lt1 ? kmh1(suggestion.lt1.speedKmh) : "",
      lt2Hr: txt(suggestion.lt2?.heartRate ?? null),
      lt2Speed: suggestion.lt2 ? kmh1(suggestion.lt2.speedKmh) : "",
    });
    setZEdited(false);
  }

  function save(makeActive: boolean) {
    setError(null);
    const hr = (s: string) => {
      if (!s.trim()) return null;
      const n = Number(s.trim());
      return Number.isInteger(n) ? n : NaN;
    };
    const sp = (s: string) => (s.trim() ? (parseBeltSpeed(s)?.kmh ?? NaN) : null);
    const vals = { lt1Hr: hr(v.lt1Hr), lt1SpeedKmh: sp(v.lt1Speed), lt2Hr: hr(v.lt2Hr), lt2SpeedKmh: sp(v.lt2Speed) };
    if (Object.values(vals).some((x) => Number.isNaN(x))) {
      return setError("Ett värde går inte att läsa. Puls som heltal, fart som 13,0 eller 4:37.");
    }
    start(async () => {
      const res = await saveTestThresholds({ testId, ...vals, active: makeActive, zones: zoneNums });
      if (!res.ok) return setError(res.error);
      router.refresh();
    });
  }

  const sugg = [
    suggestion.lt1 && `LT1 ${suggestion.lt1.heartRate ?? "–"} · ${kmh1(suggestion.lt1.speedKmh)} km/h`,
    suggestion.lt2 && `LT2 ${suggestion.lt2.heartRate ?? "–"} · ${kmh1(suggestion.lt2.speedKmh)} km/h`,
  ].filter(Boolean);

  const field = (label: string, key: keyof typeof v, placeholder: string, mode: "numeric" | "decimal") => {
    const p = key.endsWith("Speed") && v[key].trim() ? parseBeltSpeed(v[key]) : null;
    return (
      <label className="flex min-w-0 flex-col gap-1 text-xs text-[var(--ink-3)]">
        {label}
        <input
          value={v[key]}
          onChange={(e) => setV({ ...v, [key]: e.target.value })}
          inputMode={mode}
          placeholder={placeholder}
          className={`${fieldClass} w-full min-w-0`}
        />
        {p && <span className="tabular">{p.unit === "kmh" ? `${pace(p.kmh)}/km` : `${kmh1(p.kmh)} km/h`}</span>}
      </label>
    );
  };

  return (
    <div className="flex flex-col gap-3 rounded-[14px] border border-[var(--line)] p-3.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold text-[var(--foreground)]">Trösklar</span>
        <span
          className={`rounded-full border px-2.5 py-0.5 text-xs ${
            active
              ? "border-[var(--foreground)] font-semibold text-[var(--foreground)]"
              : "border-[var(--line)] text-[var(--ink-3)]"
          }`}
        >
          {active ? "Aktivt test" : "Inte aktivt"}
        </span>
      </div>
      <p className="text-sm text-[var(--ink-2)]">{statusText}</p>

      <div className="grid grid-cols-2 gap-3">
        <div className="flex min-w-0 flex-col gap-2">
          <span className="text-sm">Aerob tröskel (LT1)</span>
          <div className="grid grid-cols-2 gap-1.5">
            {field("Puls", "lt1Hr", "183", "numeric")}
            {field("Fart, km/h", "lt1Speed", "13,0", "decimal")}
          </div>
        </div>
        <div className="flex min-w-0 flex-col gap-2">
          <span className="text-sm">Anaerob tröskel (LT2)</span>
          <div className="grid grid-cols-2 gap-1.5">
            {field("Puls", "lt2Hr", "197", "numeric")}
            {field("Fart, km/h", "lt2Speed", "15,0", "decimal")}
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-1 rounded-[10px] px-3 py-2.5 text-sm text-[var(--ink-2)]" style={{ backgroundColor: "var(--surface-insight)" }}>
        <span>
          <span className="font-semibold text-[var(--foreground)]">Appens förslag ur kurvan: </span>
          {sugg.length > 0 ? sugg.join(", ") + "." : "inget."}
          {sugg.length > 0 && (
            <>
              {" "}
              <button type="button" className="underline" onClick={fillSuggestion}>
                Fyll i förslaget
              </button>
            </>
          )}
        </span>
        {suggestion.missing && <span className="text-xs text-[var(--ink-3)]">{suggestion.missing}</span>}
        <span className="text-xs text-[var(--ink-3)]">
          {SUGGESTION_METHOD} Ett förslag, inte en tolkning: andra sätt att läsa kurvan ger andra trösklar. Justera innan
          du sparar.
        </span>
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-sm">Pulszoner</span>
          {zEdited && liveZones && (
            <button type="button" className="text-xs text-[var(--ink-2)] underline" onClick={() => setZEdited(false)}>
              Räkna om ur trösklarna
            </button>
          )}
        </div>
        <div className="grid grid-cols-5 gap-1.5">
          {(
            [
              ["z2", "Z2 från"],
              ["z3", "Z3 från"],
              ["z4", "Z4 från"],
              ["z5", "Z5 från"],
              ["max", "Max"],
            ] as const
          ).map(([k, l]) => (
            <label key={k} className="flex min-w-0 flex-col gap-1 text-xs text-[var(--ink-3)]">
              {l}
              <input
                value={z[k]}
                onChange={(e) => setZ(k, e.target.value)}
                inputMode="numeric"
                className={`${fieldClass} w-full min-w-0`}
              />
            </label>
          ))}
        </div>
        {zoneNums && (
          <p className="tabular text-sm text-[var(--ink-2)]">
            Z1 under {zoneNums.z2Low} · Z2 {zoneNums.z2Low}–{zoneNums.z3Low} · Z3 {zoneNums.z3Low}–{zoneNums.z4Low} · Z4{" "}
            {zoneNums.z4Low}–{zoneNums.z5Low} · Z5 {zoneNums.z5Low}
            {zoneNums.maxHr != null ? `–${zoneNums.maxHr}` : "+"}
          </p>
        )}
        <p className="text-xs text-[var(--ink-3)]">
          {zonesDerived === false
            ? "Zonerna är inskrivna ur laboratoriets rapport. "
            : `Förslaget följer Aktivitus modell: Z3 börjar vid LT1, Z4 är bandet runt LT2 och Z5 börjar ovanför det. Två gränser är lånade från Aktivitus test 29/9 och inte uppmätta: Z2 börjar ${Z2_BELOW_LT1} slag under LT1, och bandet runt LT2 går från ${Z4_BELOW_LT2} slag under till ${Z5_ABOVE_LT2} över. Justera dem om du vet bättre. `}
          Som aktivt test gäller zonerna från {testedOnLabel}; pass före det behåller zonerna som gällde då.
        </p>
      </div>

      {error && <p className="text-sm text-[var(--foreground)]">{error}</p>}
      <div className="flex flex-wrap items-center gap-2">
        {active ? (
          <>
            <button type="button" className={primaryButtonClass} disabled={pending} onClick={() => save(true)}>
              {pending ? "Sparar…" : "Spara trösklarna"}
            </button>
            <button type="button" className={buttonClass} disabled={pending} onClick={() => save(false)}>
              Sluta använda testet
            </button>
          </>
        ) : (
          <>
            <button type="button" className={primaryButtonClass} disabled={pending} onClick={() => save(true)}>
              {pending ? "Sparar…" : "Gör till aktivt test"}
            </button>
            <button type="button" className={buttonClass} disabled={pending} onClick={() => save(false)}>
              Spara utan att aktivera
            </button>
          </>
        )}
      </div>
      {!active && (
        <p className="text-xs text-[var(--ink-3)]">
          Som aktivt test gäller trösklarna från {testedOnLabel} och framåt. Pass före det räknas mot trösklarna som
          gällde då.
        </p>
      )}
    </div>
  );
}
