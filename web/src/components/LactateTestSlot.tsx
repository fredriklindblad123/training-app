"use client";

import { useState } from "react";
import { LactateTestForm } from "@/components/LactateTestForm";
import { smallButtonClass } from "@/components/ui/controls";

/* Planerat laktattest i dagvyn (2026-12-01, begärt): "Fyll i laktattestet"
 * öppnar formuläret vid passet, med stegen ur planen förifyllda. Testet
 * kopplas till det planerade passet och till dagens Garmin-pass om det
 * finns; Garmin-passet är fortfarande det genomförda passet. */

export function LactateTestSlot(props: {
  plannedId: string;
  athlete: string | null;
  date: string;
  activityId: string | null;
  activities: { id: string; name: string | null; date: string }[];
  treadmills: { id: string; name: string; calibrated: boolean }[];
  defaultTreadmill: string | null;
  steps: { label: string; speed: string }[];
  stepMinutes: number | null;
}) {
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <button type="button" className={`${smallButtonClass} self-start`} onClick={() => setOpen(true)}>
        Fyll i laktattestet
      </button>
    );
  }
  return (
    <div className="rounded-[10px] border border-[var(--line)] p-3">
      <LactateTestForm
        athlete={props.athlete}
        initialKind="steg"
        initialDate={props.date}
        initialActivity={props.activityId}
        activities={props.activities}
        treadmills={props.treadmills}
        defaultTreadmill={props.defaultTreadmill}
        plannedWorkoutId={props.plannedId}
        initialSteps={props.steps}
        initialStepMinutes={props.stepMinutes}
        onDone={() => setOpen(false)}
      />
    </div>
  );
}
