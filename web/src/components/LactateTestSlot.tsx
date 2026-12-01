"use client";

import type { Calibration } from "@/lib/treadmill";
import { LactateTestForm } from "@/components/LactateTestForm";

/* Planerat laktattest i dagvyn: stegtabellen visas direkt under "Laktattestet"
 * (2026-12-01, begärt: puls, Borg och laktat ska kunna anges i tabellen), med
 * stegen ur planen förifyllda. Testet kopplas till det planerade passet och
 * till dagens Garmin-pass om det finns; Garmin-passet är fortfarande det
 * genomförda passet. */

export function LactateTestSlot(props: {
  plannedId: string;
  athlete: string | null;
  date: string;
  activityId: string | null;
  activities: { id: string; name: string | null; date: string }[];
  treadmills: { id: string; name: string; calibrated: boolean; calibration: Calibration }[];
  defaultTreadmill: string | null;
  steps: { label: string; speed: string; target: string | null }[];
  stepMinutes: number | null;
}) {
  return (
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
      onDone={() => {}}
    />
  );
}
