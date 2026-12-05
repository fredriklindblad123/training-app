"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getScopedProfile } from "@/lib/auth-scope";
import { MIN_SPEEDS, actualKmh, calibrationProblem, fitCalibration, pointProblem, type CalibrationPoint } from "@/lib/treadmill";

type Result = { ok: true; id: string } | { ok: false; error: string };
type SaveResult = { ok: true; treadmillId: string; calibrationId: string } | { ok: false; error: string };

function validPoint(p: CalibrationPoint): boolean {
  return (
    Number.isFinite(p.setKmh) && p.setKmh >= 4 && p.setKmh <= 30 &&
    Number.isFinite(p.actualKmh) && p.actualKmh >= 3 && p.actualKmh <= 35 &&
    (p.method === "fart" || (p.revs >= 5 && p.seconds > 0))
  );
}

/** Sparar en mätning på tomt band. Med `newBand` skapas bandet först, och
 * med `calibrationId` uppdateras en mätning som redan sparats (fler farter
 * lades till efter de första tre). */
export async function saveCalibration(input: {
  treadmillId: string | null;
  calibrationId: string | null;
  newBand: { name: string; beltLengthCm: number } | null;
  beltLengthCm: number;
  points: CalibrationPoint[];
}): Promise<SaveResult> {
  const supabase = await createClient();
  const scoped = await getScopedProfile(supabase);
  if (!scoped) return { ok: false, error: "Inte inloggad." };
  const points = input.points.filter(validPoint);
  if (new Set(points.map((p) => p.setKmh.toFixed(1))).size < MIN_SPEEDS) {
    return { ok: false, error: `Mät minst ${MIN_SPEEDS} olika farter.` };
  }
  const bad = points.map((p) => pointProblem(p.setKmh, p.actualKmh)).find(Boolean);
  if (bad) return { ok: false, error: bad };
  const fit = fitCalibration(points);
  if (!fit) return { ok: false, error: "Kunde inte räkna fram bandets linje." };
  const off = calibrationProblem(fit);
  if (off) return { ok: false, error: off };

  // Bandet kan ha tagits bort sedan mätningen började: ett utkast i
  // telefonen bar då med sig ett id som inte finns, och mätningen föll på
  // främmande nyckeln (2026-12-02, tre farter förlorade). Finns bandet inte
  // skapas det på nytt av namn och längd i stället.
  let treadmillId = input.treadmillId;
  if (treadmillId) {
    const { data: exists } = await supabase.from("treadmills").select("id").eq("id", treadmillId).maybeSingle();
    if (!exists) {
      if (!input.newBand) return { ok: false, error: "Bandet finns inte längre. Mät det som ett nytt band." };
      treadmillId = null;
    }
  }
  if (!treadmillId) {
    const name = input.newBand?.name.trim() ?? "";
    const length = input.newBand?.beltLengthCm ?? 0;
    if (!name) return { ok: false, error: "Ge bandet ett namn." };
    if (!(length >= 100 && length <= 1000)) return { ok: false, error: "Bandets längd ser inte rätt ut." };
    const { data: same } = await supabase.from("treadmills").select("id").ilike("name", name).limit(1);
    if (same && same.length > 0) {
      return { ok: false, error: `Det finns redan ett band som heter ${name}. Byt namn, eller välj Mät igen på det bandet.` };
    }
    const { data, error } = await supabase
      .from("treadmills")
      .insert({ name, belt_length_cm: length })
      .select("id")
      .single();
    if (error || !data) return { ok: false, error: "Kunde inte spara bandet." };
    treadmillId = data.id as string;
  }

  const row = {
    treadmill_id: treadmillId,
    belt_length_cm: input.beltLengthCm,
    points,
    slope: fit.slope,
    intercept: fit.intercept,
  };
  const { data, error } = input.calibrationId
    ? await supabase.from("treadmill_calibrations").update(row).eq("id", input.calibrationId).select("id").single()
    : await supabase.from("treadmill_calibrations").insert(row).select("id").single();
  if (error || !data) {
    console.error("saveCalibration", error);
    return { ok: false, error: `Kunde inte spara mätningen (${error?.message ?? "okänt fel"}). Farterna finns kvar; tryck Spara mätningen igen.` };
  }
  revalidatePath("/lopband");
  revalidatePath("/dashboard");
  return { ok: true, treadmillId, calibrationId: data.id as string };
}

/** Kontrollmätningen med löpare: en fart, jämförd med linjen för tomt band. */
export async function saveLoadedCheck(input: { calibrationId: string; point: CalibrationPoint }): Promise<Result> {
  const supabase = await createClient();
  if (!validPoint(input.point)) return { ok: false, error: "Mätningen räckte inte." };
  const { data: cal } = await supabase
    .from("treadmill_calibrations")
    .select("id, slope, intercept")
    .eq("id", input.calibrationId)
    .maybeSingle();
  if (!cal) return { ok: false, error: "Hittar inte mätningen." };
  const empty = actualKmh(
    { slope: Number(cal.slope), intercept: Number(cal.intercept), loadedFactor: null },
    input.point.setKmh,
  );
  const factor = input.point.actualKmh / empty;
  // Mer än 10 % åt något håll är troligen en felmätning, inte bandet.
  if (!(factor > 0.9 && factor < 1.1)) {
    return { ok: false, error: "Skillnaden mot tomt band blev över 10 %. Mät gärna igen." };
  }
  const { error } = await supabase
    .from("treadmill_calibrations")
    .update({ loaded_factor: factor, loaded_point: input.point })
    .eq("id", input.calibrationId);
  if (error) return { ok: false, error: "Bara den som mätte bandet kan lägga till kontrollen." };
  revalidatePath("/lopband");
  return { ok: true, id: input.calibrationId };
}

/** Tar bort ett band med alla mätningar. Bara den som skapade bandet (RLS).
 * Löpare som hade bandet valt blir utan band (on delete set null). */
export async function deleteTreadmill(id: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const supabase = await createClient();
  if (!id) return { ok: false, error: "Inget band." };
  // Bilden först: den följer inte med när raden tas bort.
  const { data: band } = await supabase.from("treadmills").select("photo_path").eq("id", id).maybeSingle();
  // .select() för att se om raden faktiskt togs bort: RLS nekar tyst, och
  // utan kontrollen hände ingenting synligt när en annan än skaparen tryckte.
  const { data, error } = await supabase.from("treadmills").delete().eq("id", id).select("id");
  if (error || !data || data.length === 0) {
    return {
      ok: false,
      error:
        "Databasen lät inte dig ta bort bandet. Tränare får ta bort band först när migrationen 20261129180000_treadmills_coach_manage.sql är körd.",
    };
  }
  if (band?.photo_path) await supabase.storage.from("treadmill-photos").remove([band.photo_path as string]);
  revalidatePath("/lopband");
  revalidatePath("/dashboard");
  return { ok: true };
}

/** Bild på bandet (2026-11-29). Förminskad i webbläsaren (lib/resize-image.ts).
 * Sökväg <band-id>/<tidsstämpel>.jpg; den förra bilden tas bort. */
export async function uploadTreadmillPhoto(formData: FormData): Promise<{ ok: true } | { ok: false; error: string }> {
  const supabase = await createClient();
  const id = formData.get("treadmill_id") as string;
  const photo = formData.get("photo") as File | null;
  if (!id || !photo || photo.size === 0) return { ok: false, error: "Ingen bild." };
  if (photo.size > 3_000_000) return { ok: false, error: "Bilden är för stor." };
  const { data: band } = await supabase.from("treadmills").select("photo_path").eq("id", id).maybeSingle();
  const path = `${id}/${Date.now()}.jpg`;
  const { error } = await supabase.storage
    .from("treadmill-photos")
    .upload(path, photo, { contentType: "image/jpeg", upsert: false });
  if (error) return { ok: false, error: "Bara den som lagt in bandet kan byta bild." };
  const { error: uErr } = await supabase.from("treadmills").update({ photo_path: path }).eq("id", id);
  if (uErr) return { ok: false, error: "Kunde inte spara bilden på bandet." };
  if (band?.photo_path) await supabase.storage.from("treadmill-photos").remove([band.photo_path as string]);
  revalidatePath("/lopband");
  return { ok: true };
}

/** Kör ett planerat pass på ett mätt band (null = inget band). */
export async function setPlannedTreadmill(
  plannedId: string,
  treadmillId: string | null,
  /** Passet är markerat som löpbandspass och ska förbli det utan band. */
  keepOnTreadmill = false,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const supabase = await createClient();
  // Ett valt band betyder löpband; "Inte på band" tar bort båda.
  const { error } = await supabase
    .from("planned_workouts")
    .update({ treadmill_id: treadmillId, on_treadmill: treadmillId != null || keepOnTreadmill })
    .eq("id", plannedId);
  if (error) {
    return {
      ok: false,
      error: error.message.includes("treadmill_id")
        ? "Bandvalet är inte på plats i databasen än."
        : "Kunde inte spara bandet för passet.",
    };
  }
  revalidatePath("/dashboard");
  revalidatePath("/calendar", "layout");
  return { ok: true };
}

/** Sparar bara bandet (namn och längd), utan mätning (2026-12-01). Förut
 * sparades ett nytt band först när tre farter var mätta; ett band som lagts
 * in med namn, längd och bild men inte mätts försvann utan att det syntes. */
export async function createTreadmill(input: {
  name: string;
  beltLengthCm: number;
}): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const supabase = await createClient();
  const name = input.name.trim();
  if (!name) return { ok: false, error: "Ge bandet ett namn." };
  {
    const { data: same } = await supabase.from("treadmills").select("id").ilike("name", name).limit(1);
    if (same && same.length > 0) return { ok: false, error: `Det finns redan ett band som heter ${name}.` };
  }
  if (!(input.beltLengthCm >= 100 && input.beltLengthCm <= 1000)) return { ok: false, error: "Bandets längd ser inte rätt ut." };
  const { data, error } = await supabase
    .from("treadmills")
    .insert({ name, belt_length_cm: input.beltLengthCm })
    .select("id")
    .single();
  if (error || !data) return { ok: false, error: "Kunde inte spara bandet." };
  revalidatePath("/lopband");
  return { ok: true, id: data.id as string };
}
