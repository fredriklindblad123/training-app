"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getScopedProfile, resolveScopedUserId } from "@/lib/auth-scope";
import { setKmhFor } from "@/lib/treadmill";
import { zoneOrderError, zonesFromThresholds, type ZoneBounds } from "@/lib/zones-from-thresholds";

export type SampleInput = {
  label: string | null;
  offsetSeconds: number | null;
  /** Verklig fart (2026-12-01, begärt: "det som ska loggas är verklig fart"). */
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
  /** Stegtest: gör testet aktivt — dess trösklar gäller från testdatumet. */
  useAsThresholds: boolean;
  samples: SampleInput[];
  /** Det planerade laktattestet som mätningen hör till (dagvyn). */
  plannedWorkoutId?: string | null;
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

  // Farten anges som verklig fart. Med ett mätt band sparas också vad
  // bandet skulle ställas på för den (belt_speed_kmh).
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
      lt1_speed_kmh: input.lt1SpeedKmh,
      lt2_hr: input.lt2Hr,
      lt2_speed_kmh: input.lt2SpeedKmh,
      note: input.note?.trim() || null,
      planned_workout_id: input.plannedWorkoutId ?? null,
      active: input.kind === "steg" && input.useAsThresholds && (input.lt1Hr != null || input.lt2Hr != null),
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
      speed_kmh: s.speedKmh,
      belt_speed_kmh: calibration && s.speedKmh != null ? Math.round(setKmhFor(calibration, s.speedKmh) * 10) / 10 : null,
      heart_rate: s.heartRate,
      lactate_mmol: s.lactateMmol,
      rpe: s.rpe,
    })),
  );
  if (sErr) {
    await supabase.from("lactate_tests").delete().eq("id", test.id);
    return { ok: false, error: "Kunde inte spara mätvärdena." };
  }

  if (input.kind === "steg" && input.useAsThresholds) {
    // Zonerna ur trösklarna, samma förslag som panelen på Laktat visar.
    if (input.lt1Hr != null && input.lt2Hr != null) {
      const { data: prof } = await supabase.from("profiles").select("max_hr").eq("id", userId).maybeSingle();
      const top = Math.max(0, prof?.max_hr ?? 0, ...samples.map((s) => s.heartRate ?? 0));
      const zones = zonesFromThresholds(input.lt1Hr, input.lt2Hr, top > 0 ? top : null);
      if (zones) {
        await upsertTestZoneSet(supabase, {
          testId: test.id,
          userId,
          testedOn: input.testedOn,
          zoneSetId: null,
          zones,
          lt1Hr: input.lt1Hr,
          lt2Hr: input.lt2Hr,
          lt1SpeedKmh: input.lt1SpeedKmh,
          lt2SpeedKmh: input.lt2SpeedKmh,
        });
      }
    }
    await syncProfileThresholds(supabase, userId, null);
  }

  revalidateThresholdViews();
  return { ok: true };
}

type Supa = Awaited<ReturnType<typeof createClient>>;

function revalidateThresholdViews() {
  revalidatePath("/laktat");
  revalidatePath("/trender");
  revalidatePath("/dashboard");
  revalidatePath("/settings");
  revalidatePath("/calendar", "layout");
}

/* Profilens trösklar är "trösklarna nu" (lib/threshold-history.ts): det
 * senaste aktiva testets. Körs efter varje ändring av vilket test som är
 * aktivt eller av ett aktivt tests trösklar.
 *
 * Finns inget aktivt test kvar rensas profilen bara om den fortfarande har
 * det borttagna testets värden — handinmatade trösklar under Inställningar
 * får stå kvar. */
async function syncProfileThresholds(
  supabase: Supa,
  userId: string,
  removed: { lt1Hr: number | null; lt2Hr: number | null } | null,
) {
  const { data: latest } = await supabase
    .from("lactate_tests")
    .select("tested_on, lt1_hr, lt2_hr")
    .eq("user_id", userId)
    .eq("kind", "steg")
    .eq("active", true)
    .order("tested_on", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (latest) {
    await supabase
      .from("profiles")
      .update({
        lt1_hr: latest.lt1_hr,
        lt2_hr: latest.lt2_hr,
        lt2_source: latest.lt2_hr != null ? "test_lactate" : null,
        lt2_measured_on: latest.lt2_hr != null ? latest.tested_on : null,
      })
      .eq("id", userId);
    return;
  }
  if (!removed) return;
  const { data: prof } = await supabase.from("profiles").select("lt1_hr, lt2_hr").eq("id", userId).maybeSingle();
  if (prof && prof.lt1_hr === removed.lt1Hr && prof.lt2_hr === removed.lt2Hr) {
    await supabase
      .from("profiles")
      .update({ lt1_hr: null, lt2_hr: null, lt2_source: null, lt2_measured_on: null })
      .eq("id", userId);
  }
}

export async function deleteLactateTest(formData: FormData) {
  const supabase = await createClient();
  const id = formData.get("test_id") as string;
  if (!id) return;
  const { data: t } = await supabase
    .from("lactate_tests")
    .select("user_id, active, lt1_hr, lt2_hr, zone_set_id")
    .eq("id", id)
    .maybeSingle();
  await supabase.from("lactate_tests").delete().eq("id", id);
  if (t?.zone_set_id) await dropDerivedZoneSet(supabase, t.zone_set_id);
  if (t?.active) await syncProfileThresholds(supabase, t.user_id, { lt1Hr: t.lt1_hr, lt2Hr: t.lt2_hr });
  revalidateThresholdViews();
}

/* Ett stegtests tolkade trösklar, och om testet är aktivt (2026-12-15,
 * begärt). Ett aktivt test gäller från sitt datum och framåt; se
 * lib/threshold-history.ts. */
export async function saveTestThresholds(input: {
  testId: string;
  lt1Hr: number | null;
  lt1SpeedKmh: number | null;
  lt2Hr: number | null;
  lt2SpeedKmh: number | null;
  active: boolean;
  /** Pulszonerna som ska gälla från testdatumet när testet är aktivt. */
  zones: ZoneBounds | null;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const supabase = await createClient();
  const { data: t } = await supabase
    .from("lactate_tests")
    .select("user_id, kind, active, lt1_hr, lt2_hr, tested_on, zone_set_id")
    .eq("id", input.testId)
    .maybeSingle();
  if (!t) return { ok: false, error: "Hittar inte testet." };
  if (t.kind !== "steg") return { ok: false, error: "Bara stegtest har trösklar." };
  if (!okNum(input.lt1Hr, 80, 230) || !okNum(input.lt2Hr, 80, 230)) return { ok: false, error: "En puls ser inte rätt ut." };
  if (!okNum(input.lt1SpeedKmh, 4, 35) || !okNum(input.lt2SpeedKmh, 4, 35)) return { ok: false, error: "En fart ser inte rätt ut." };
  if (input.lt1Hr != null && input.lt2Hr != null && input.lt1Hr >= input.lt2Hr) {
    return { ok: false, error: "LT1 ska ligga under LT2." };
  }
  if (input.active && input.lt1Hr == null && input.lt2Hr == null) {
    return { ok: false, error: "Ett aktivt test behöver minst en tröskel i puls." };
  }
  if (input.active && input.zones) {
    const zErr = zoneOrderError(input.zones);
    if (zErr) return { ok: false, error: zErr };
  }
  const { error } = await supabase
    .from("lactate_tests")
    .update({
      lt1_hr: input.lt1Hr,
      lt1_speed_kmh: input.lt1SpeedKmh,
      lt2_hr: input.lt2Hr,
      lt2_speed_kmh: input.lt2SpeedKmh,
      active: input.active,
    })
    .eq("id", input.testId);
  if (error) return { ok: false, error: "Kunde inte spara trösklarna." };

  // Pulszonerna följer testet: aktivt med zoner → en uppsättning från
  // testdatumet; annars bort med appens egen (laboratoriets står kvar).
  if (input.active && input.zones) {
    const zErr = await upsertTestZoneSet(supabase, {
      testId: input.testId,
      userId: t.user_id,
      testedOn: t.tested_on,
      zoneSetId: t.zone_set_id,
      zones: input.zones,
      lt1Hr: input.lt1Hr,
      lt2Hr: input.lt2Hr,
      lt1SpeedKmh: input.lt1SpeedKmh,
      lt2SpeedKmh: input.lt2SpeedKmh,
    });
    if (zErr) return { ok: false, error: zErr };
  } else if (t.zone_set_id) {
    await dropDerivedZoneSet(supabase, t.zone_set_id);
  }

  if (input.active || t.active) {
    await syncProfileThresholds(supabase, t.user_id, t.active && !input.active ? { lt1Hr: t.lt1_hr, lt2Hr: t.lt2_hr } : null);
  }
  revalidateThresholdViews();
  return { ok: true };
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

/* Testets zonuppsättning (hr_zone_sets), giltig från testdatumet. Finns
 * redan en kopplad uppsättning uppdateras den — också laboratoriets, om
 * tolkaren ändrat dess gränser. Annars skapas en härledd (derived). Ändringen
 * räknar om zontiden på alla pass (triggern hr_zone_sets_recompute), och
 * compute_lab_zones låter varje pass räknas mot uppsättningen som gällde då. */
async function upsertTestZoneSet(
  supabase: Supa,
  a: {
    testId: string;
    userId: string;
    testedOn: string;
    zoneSetId: string | null;
    zones: ZoneBounds;
    lt1Hr: number | null;
    lt2Hr: number | null;
    lt1SpeedKmh: number | null;
    lt2SpeedKmh: number | null;
  },
): Promise<string | null> {
  const values = {
    z2_low: a.zones.z2Low,
    z3_low: a.zones.z3Low,
    z4_low: a.zones.z4Low,
    z5_low: a.zones.z5Low,
    max_hr: a.zones.maxHr,
    lt1_hr: a.lt1Hr,
    lt2_hr: a.lt2Hr,
    lt1_speed_kmh: a.lt1SpeedKmh,
    lt2_speed_kmh: a.lt2SpeedKmh,
  };
  if (a.zoneSetId) {
    const { error } = await supabase.from("hr_zone_sets").update(values).eq("id", a.zoneSetId);
    return error ? "Kunde inte spara zonerna." : null;
  }
  // En uppsättning per löpare och dag (unique). Finns en redan samma dag,
  // utan test, tar testet över den i stället för att krocka.
  const { data: same } = await supabase
    .from("hr_zone_sets")
    .select("id")
    .eq("user_id", a.userId)
    .eq("valid_from", a.testedOn)
    .maybeSingle();
  let id = same?.id as string | undefined;
  if (id) {
    const { error } = await supabase.from("hr_zone_sets").update(values).eq("id", id);
    if (error) return "Kunde inte spara zonerna.";
  } else {
    const { data: ins, error } = await supabase
      .from("hr_zone_sets")
      .insert({
        ...values,
        user_id: a.userId,
        valid_from: a.testedOn,
        source: "test_lactate",
        label: "Laktattest, zoner räknade ur trösklarna",
        derived: true,
      })
      .select("id")
      .single();
    if (error || !ins) return "Kunde inte spara zonerna.";
    id = ins.id as string;
  }
  await supabase.from("lactate_tests").update({ zone_set_id: id }).eq("id", a.testId);
  return null;
}

/** Tar bort en zonuppsättning som appen räknat fram. Laboratoriets
 * inskrivna zoner (derived = false) rörs aldrig. */
async function dropDerivedZoneSet(supabase: Supa, zoneSetId: string) {
  await supabase.from("hr_zone_sets").delete().eq("id", zoneSetId).eq("derived", true);
}
