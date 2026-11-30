"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { fieldClass } from "@/components/ui/controls";
import { kmhToPace, paceToKmh, parseBeltSpeed, setKmhFor } from "@/lib/treadmill";
import type { BandOption } from "@/lib/treadmill-options";
import { setPlannedTreadmill } from "@/app/(app)/lopband/actions";
import { TREADMILL_TEXT } from "@/components/TreadmillBadge";

/* Löpband för ett planerat pass (2026-11-29, begärt).
 *
 * Löparen väljer det mätta band passet ska köras på, och får vad bandet ska
 * ställas på för passets planerade fart — i både min/km och km/h, eftersom
 * band visar det ena eller det andra. Farter som bara står i passets text
 * ("3×10 min i 3:40") räknas om i fältet "Annan fart".
 *
 * Valet sparas på passet, så att synken räknar om farten i Garmin-
 * kommentaren med samma band (api/index.py). */

const paceText = (secPerKm: number) => {
  const s = Math.round(secPerKm);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
const kmhText = (k: number) => k.toFixed(1).replace(".", ",");

function Setting({ band, wantedKmh }: { band: BandOption; wantedKmh: number }) {
  const set = setKmhFor(band.calibration, wantedKmh);
  return (
    <span className="tabular">
      ställ in <strong className="text-[var(--foreground)]">{paceText(kmhToPace(set))}/km</strong> ({kmhText(set)} km/h)
    </span>
  );
}

export function BeltForPass({
  plannedId,
  targetPace,
  bands,
  chosenId,
  passText = "",
  onTreadmill = false,
}: {
  /** Passet är markerat som löpbandspass (underlag i redigeraren). */
  onTreadmill?: boolean;
  /** Passets titel och beskrivning: nämner de löpband och inget band är
   * mätt än, visas vägen till Löpband i stället för ingenting. */
  passText?: string;
  plannedId: string;
  /** Passets planerade fart, s/km. */
  targetPace: number | null;
  bands: BandOption[];
  chosenId: string | null;
}) {
  const [chosen, setChosen] = useState(chosenId ?? "");
  const [other, setOther] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  if (bands.length === 0) {
    if (!onTreadmill && !TREADMILL_TEXT.test(passText)) return null;
    return (
      <p className="text-sm text-[var(--ink-2)]">
        Passet går på löpband, men inget band är mätt än.{" "}
        <a href="/lopband" className="underline underline-offset-2">
          Mät bandet
        </a>
        , så visas vad det ska ställas på för passets fart.
      </p>
    );
  }
  const band = bands.find((b) => b.id === chosen) ?? null;
  const otherSpeed = other.trim() ? parseBeltSpeed(other) : null;

  /* Omräkningen visas direkt, även om valet inte gick att spara: den
     behövs vid bandet, sparandet är för synken. */
  function choose(id: string) {
    setChosen(id);
    setError(null);
    start(async () => {
      const res = await setPlannedTreadmill(plannedId, id || null, onTreadmill);
      if (!res.ok) setError(`${res.error} Omräkningen fungerar ändå, men valet sparas inte på passet.`);
      else router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-1.5 text-sm text-[var(--ink-2)]">
      <label className="flex flex-wrap items-center gap-2">
        <span>Kör på löpband</span>
        <select value={chosen} onChange={(e) => choose(e.target.value)} disabled={pending} className={`${fieldClass} max-w-[14rem]`}>
          <option value="">{onTreadmill ? "Inget band valt" : "Inte på band"}</option>
          {bands.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
      </label>
      {!band && (onTreadmill || TREADMILL_TEXT.test(passText)) && (
        <p className="text-xs text-[var(--ink-3)]">Passet går på band. Välj bandet, så visas vad det ska ställas på.</p>
      )}
      {band && (
        <>
          {band.photoUrl && (
            // eslint-disable-next-line @next/next/no-img-element -- tillfällig länk ur privat bucket
            <img src={band.photoUrl} alt={`Bild på ${band.name}`} className="h-24 w-36 rounded-md object-cover" />
          )}
          {targetPace ? (
            <p>
              Planerat {paceText(targetPace)}/km: <Setting band={band} wantedKmh={paceToKmh(targetPace)} />
            </p>
          ) : (
            <p className="text-xs text-[var(--ink-3)]">Passet har ingen planerad fart. Räkna om en fart här:</p>
          )}
          <label className="flex flex-wrap items-center gap-2">
            <span>Annan fart</span>
            <input value={other} onChange={(e) => setOther(e.target.value)} placeholder="3:40" inputMode="decimal" className={`${fieldClass} w-20`} />
            {otherSpeed && <Setting band={band} wantedKmh={otherSpeed.kmh} />}
          </label>
          {band.calibration.loadedFactor == null && (
            <p className="text-xs text-[var(--ink-3)]">Bandet är mätt utan löpare. Med en löpare på går det oftast något långsammare.</p>
          )}
        </>
      )}
      {error && <p className="text-xs text-[var(--ink-3)]">{error}</p>}
    </div>
  );
}
