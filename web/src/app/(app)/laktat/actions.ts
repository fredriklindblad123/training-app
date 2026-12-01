"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getScopedProfile, resolveScopedUserId } from "@/lib/auth-scope";
import { actualKmh } from "@/lib/treadmill";

export type SampleInput = {
  label: string | null;
  offsetSeconds: number | null;
  /** Farten som angavs: bandets visade fart på ett löpband, annars verklig. */
  speedKmh: number | null;
  heartRate: number | null;
  lactateMmol: number;
  rpe: number | null;
};

export type LactateTestInput = {
  athlete: string | null;
  testedOn: string;
  kind: "steg" | "pass";
  surface: "lopband" | "bana_ute" | "bana_inne" | "vag";
  inclinePct: number | null;
  treadmillId: string | null;
  analyzer: string;
  activityId: string | null;
  lt1Hr: number | null;
  lt1SpeedKmh: number | null;
  lt2Hr: number | null;
  lt2SpeedKmh: number | null;
  note: string | null;
  /** Stegtest: gör testets trösklar till löparens (profiles.lt1_hr/lt2_hr). */
  useAsThresholds: boolean;
  samples: SampleInput[];
};

const okNum = (v: number | null, lo: number, hi: number) => v == null || (Number.isFinite(v) && v >= lo && v <= hi);

export async function saveLactateTest(input: LactateTestInput): Promise<{ ok: true } | { ok: false; error: string }> {
  const supabase = await createClient();
  const scoped = await getScopedProfile(supabase);
  if (!scoped) return { ok: false, error: "Inte inloggad." };
  const userId = resolveScopedUserId(scoped, input.athlete ?? undefined);

  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.testedOn)) return { ok: false, error: "Ange datum." };
  const samples = input.samples.filter((s) => Number.isFinite(s.lactateMmol));
  if (samples.length === 0) return { ok: false, error: "Fyll i minst ett laktatvärde." };
  for (const s of samples) {
    if (!okNum(s.lactateMmol, 0, 39.9)) return { ok: false, error: `Laktatvärdet ${s.lactateMmol} ser inte rätt ut.` };
    if (!okNum(s.heartRate, 40, 240)) return { ok: false, error: `Pulsen ${s.heartRate} ser inte rätt ut.` };
    if (!okNum(s.speedKmh, 4, 35)) return { ok: false, error: "En fart ser inte rätt ut." };
    if (!okNum(s.rpe, 6, 20)) return { ok: false, error: "Borg ska vara mellan 6 och 20." };
  }
  if (input.lt1Hr != null && input.lt2Hr != null && input.lt1Hr >= input.lt2Hr) {
    return { ok: false, error: "Aerob tröskel ska ligga under anaerob." };
  }

  // Löpband med mätt band: farten räknas om till verklig fart.
  let calibration: { slope: number; intercept: number; loadedFactor: number | null } | null = null;
  if (input.surface === "lopband" && input.treadmillId) {
    const { data: cal } = await supabase
      .from("treadmill_calibrations")
      .select("slope, intercept, loaded_factor")
      .eq("treadmill_id", input.treadmillId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (cal) {
      calibration = {
        slope: Number(cal.slope),
        intercept: Number(cal.intercept),
        loadedFactor: cal.loaded_factor != null ? Number(cal.loaded_factor) : null,
      };
    }
  }
  const real = (k: number | null) => (k == null ? null : calibration ? actualKmh(calibration, k) : k);

  const { data: test, error } = await supabase
    .from("lactate_tests")
    .insert({
      user_id: userId,
      tested_on: input.testedOn,
      kind: input.kind,
      surface: input.surface,
      incline_pct: input.surface === "lopband" ? input.inclinePct : null,
      treadmill_id: input.surface === "lopband" ? input.treadmillId : null,
      analyzer: input.analyzer,
      activity_id: input.activityId,
      lt1_hr: input.lt1Hr,
      lt1_speed_kmh: real(input.lt1SpeedKmh),
      lt2_hr: input.lt2Hr,
      lt2_speed_kmh: real(input.lt2SpeedKmh),
      note: input.note?.trim() || null,
    })
    .select("id")
    .single();
  if (error || !test) return { ok: false, error: "Kunde inte spara testet." };

  const { error: sErr } = await supabase.from("lactate_samples").insert(
    samples.map((s, i) => ({
      test_id: test.id,
      user_id: userId,
      seq: i,
      label: s.label?.trim() || null,
      offset_seconds: s.offsetSeconds,
      speed_kmh: real(s.speedKmh),
      belt_speed_kmh: calibration ? s.speedKmh : null,
      heart_rate: s.heartRate,
      lactate_mmol: s.lactateMmol,
      rpe: s.rpe,
    })),
  );
  if (sErr) {
    await supabase.from("lactate_tests").delete().eq("id", test.id);
    return { ok: false, error: "Kunde inte spara mätvärdena." };
  }

  if (input.kind === "steg" && input.useAsThresholds && (input.lt1Hr != null || input.lt2Hr != null)) {
    await supabase
      .from("profiles")
      .update({
        ...(input.lt1Hr != null ? { lt1_hr: input.lt1Hr } : {}),
        ...(input.lt2Hr != null
          ? { lt2_hr: input.lt2Hr, lt2_source: "test_lactate", lt2_measured_on: input.testedOn }
          : {}),
      })
      .eq("id", userId);
  }

  revalidatePath("/laktat");
  revalidatePath("/trender");
  return { ok: true };
}

export async function deleteLactateTest(formData: FormData) {
  const supabase = await createClient();
  const id = formData.get("test_id") as string;
  if (!id) return;
  await supabase.from("lactate_tests").delete().eq("id", id);
  revalidatePath("/laktat");
}

/* Laktat från ett pass, inmatat i varvtabellen (2026-11-30, begärt). Ett
 * test per aktivitet: en ny inmatning ersätter den förra. Raderna märks
 * "Rep n" efter repnumret i tabellen, så att de hamnar på rätt rad igen. */
export type LapLactateRow = {
  rep: number;
  /** Klockans varv (merged_splits) och dess värden — en ögonblicksbild. */
  splitIndex: number;
  garminSpeedKmh: number | null;
  garminHeartRate: number | null;
  garminDurationSeconds: number | null;
  /** Testledarens egna värden; null = inget angett. */
  speedKmh: number | null;
  heartRate: number | null;
  lactateMmol: number;
  rpe: number | null;
};

export async function saveLapLactate(input: {
  activityId: string;
  surface: "lopband" | "bana_ute" | "bana_inne" | "vag";
  analyzer: string;
  rows: LapLactateRow[];
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const supabase = await createClient();
  const { data: act } = await supabase
    .from("activities")
    .select("id, user_id, start_time")
    .eq("id", input.activityId)
    .maybeSingle();
  if (!act) return { ok: false, error: "Hittar inte passet." };
  const rows = input.rows.filter((r) => Number.isFinite(r.lactateMmol));
  for (const r of rows) {
    if (!okNum(r.lactateMmol, 0, 39.9)) return { ok: false, error: `Laktatvärdet ${r.lactateMmol} ser inte rätt ut.` };
    if (!okNum(r.heartRate, 40, 240)) return { ok: false, error: `Pulsen ${r.heartRate} ser inte rätt ut.` };
    if (!okNum(r.speedKmh, 4, 35)) return { ok: false, error: "En fart ser inte rätt ut." };
    if (!okNum(r.rpe, 6, 20)) return { ok: false, error: "Borg ska vara mellan 6 och 20." };
  }

  // Den förra inmatningen för passet ersätts (stickarna följer med, cascade),
  // också en som matats in mot dagens planerade pass innan synken: värdena
  // finns nu i varvtabellens inmatning.
  await supabase.from("lactate_tests").delete().eq("activity_id", input.activityId).eq("kind", "pass");
  const day = new Date(act.start_time as string).toLocaleDateString("sv-SE", { timeZone: "Europe/Stockholm" });
  await supabase
    .from("lactate_tests")
    .delete()
    .eq("user_id", act.user_id)
    .eq("tested_on", day)
    .eq("kind", "pass")
    .is("activity_id", null)
    .not("planned_workout_id", "is", null);
  if (rows.length === 0) {
    revalidatePath("/calendar", "layout");
    revalidatePath("/laktat");
    revalidatePath("/dashboard");
    return { ok: true };
  }

  const testedOn = new Date(act.start_time as string).toLocaleDateString("sv-SE", { timeZone: "Europe/Stockholm" });
  const { data: test, error } = await supabase
    .from("lactate_tests")
    .insert({
      user_id: act.user_id,
      tested_on: testedOn,
      kind: "pass",
      surface: input.surface,
      analyzer: input.analyzer,
      activity_id: input.activityId,
    })
    .select("id")
    .single();
  if (error || !test) return { ok: false, error: "Kunde inte spara laktatet." };
  const { error: sErr } = await supabase.from("lactate_samples").insert(
    rows.map((r, i) => ({
      test_id: test.id,
      user_id: act.user_id,
      seq: i,
      label: `Rep ${r.rep}`,
      split_index: r.splitIndex,
      garmin_speed_kmh: r.garminSpeedKmh != null ? Math.round(r.garminSpeedKmh * 100) / 100 : null,
      garmin_heart_rate: r.garminHeartRate,
      garmin_duration_seconds: r.garminDurationSeconds,
      speed_kmh: r.speedKmh,
      heart_rate: r.heartRate,
      lactate_mmol: r.lactateMmol,
      rpe: r.rpe,
    })),
  );
  if (sErr) {
    await supabase.from("lactate_tests").delete().eq("id", test.id);
    return { ok: false, error: "Kunde inte spara mätvärdena." };
  }
  revalidatePath("/calendar", "layout");
  revalidatePath("/laktat");
  revalidatePath("/dashboard");
  return { ok: true };
}


/* Laktat per planerad intervall (2026-12-01, begärt): "6 × 5 min" blir sex
 * rader, och laktatet kan matas in innan passet kommit från klockan. Ett
 * test per planerat pass; en ny inmatning ersätter den förra. Raderna märks
 * "Rep n", så att de hamnar på motsvarande rep i varvtabellen när passet
 * synkats (lib/day-laps.ts). */
export type PlannedLactateRow = {
  rep: number;
  /** "5 min @ 3:55" — vad intervallen var planerad som. */
  planned: string;
  speedKmh: number | null;
  heartRate: number | null;
  lactateMmol: number;
  rpe: number | null;
};

export async function savePlannedLactate(input: {
  plannedWorkoutId: string;
  surface: "lopband" | "bana_ute" | "bana_inne" | "vag";
  analyzer: string;
  rows: PlannedLactateRow[];
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const supabase = await createClient();
  const { data: plan } = await supabase
    .from("planned_workouts")
    .select("id, user_id, scheduled_date")
    .eq("id", input.plannedWorkoutId)
    .maybeSingle();
  if (!plan) return { ok: false, error: "Hittar inte passet." };
  const rows = input.rows.filter((r) => Number.isFinite(r.lactateMmol));
  for (const r of rows) {
    if (!okNum(r.lactateMmol, 0, 39.9)) return { ok: false, error: `Laktatvärdet ${r.lactateMmol} ser inte rätt ut.` };
    if (!okNum(r.heartRate, 40, 240)) return { ok: false, error: `Pulsen ${r.heartRate} ser inte rätt ut.` };
    if (!okNum(r.speedKmh, 4, 35)) return { ok: false, error: "En fart ser inte rätt ut." };
    if (!okNum(r.rpe, 6, 20)) return { ok: false, error: "Borg ska vara mellan 6 och 20." };
  }
  await supabase.from("lactate_tests").delete().eq("planned_workout_id", input.plannedWorkoutId).eq("kind", "pass");
  if (rows.length > 0) {
    const { data: test, error } = await supabase
      .from("lactate_tests")
      .insert({
        user_id: plan.user_id,
        tested_on: plan.scheduled_date,
        kind: "pass",
        surface: input.surface,
        analyzer: input.analyzer,
        planned_workout_id: input.plannedWorkoutId,
      })
      .select("id")
      .single();
    if (error || !test) return { ok: false, error: "Kunde inte spara laktatet." };
    const { error: sErr } = await supabase.from("lactate_samples").insert(
      rows.map((r, i) => ({
        test_id: test.id,
        user_id: plan.user_id,
        seq: i,
        label: `Rep ${r.rep}`,
        speed_kmh: r.speedKmh,
        heart_rate: r.heartRate,
        lactate_mmol: r.lactateMmol,
        rpe: r.rpe,
      })),
    );
    if (sErr) {
      await supabase.from("lactate_tests").delete().eq("id", test.id);
      return { ok: false, error: "Kunde inte spara mätvärdena." };
    }
  }
  revalidatePath("/calendar", "layout");
  revalidatePath("/laktat");
  revalidatePath("/dashboard");
  return { ok: true };
}
