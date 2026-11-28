import { createClient } from "@/lib/supabase/server";
import { getScopedProfile } from "@/lib/auth-scope";
import { Page, PageHeader } from "@/components/ui/Page";
import { HowCalculated } from "@/components/ui/Explain";
import { TreadmillPanel, type BandView } from "@/components/TreadmillPanel";
import { photoUrls } from "@/lib/treadmill-options";
import type { CalibrationPoint } from "@/lib/treadmill";

/* Löpband (2026-11-28): mät ett bands verkliga fart och spara det, så att
 * farten på bandet blir den man tror. Se lib/treadmill.ts.
 *
 * Banden är gruppens (2026-11-29, begärt): alla ser alla mätta band, och
 * bandet väljs på passet som körs på det — inte per löpare. Varje band kan
 * ha en bild, så att det syns vilket band som menas. */

export default async function LopbandPage() {
  const supabase = await createClient();
  const scoped = await getScopedProfile(supabase);
  if (!scoped) return null;

  const [{ data: bandRows }, { data: calRows }] = await Promise.all([
    supabase.from("treadmills").select("id, name, belt_length_cm, created_by, photo_path").order("name"),
    supabase
      .from("treadmill_calibrations")
      .select("id, treadmill_id, measured_on, measured_by, points, slope, intercept, loaded_factor, created_at")
      .order("created_at", { ascending: false }),
  ]);

  type CalRow = {
    id: string;
    treadmill_id: string;
    measured_on: string;
    measured_by: string;
    points: CalibrationPoint[];
    slope: number;
    intercept: number;
    loaded_factor: number | null;
  };
  const latest = new Map<string, CalRow>();
  for (const c of (calRows ?? []) as CalRow[]) if (!latest.has(c.treadmill_id)) latest.set(c.treadmill_id, c);

  const rows = (bandRows ?? []) as {
    id: string;
    name: string;
    belt_length_cm: number;
    created_by: string;
    photo_path: string | null;
  }[];
  const urls = await photoUrls(supabase, rows.map((b) => b.photo_path));

  const bands: BandView[] = rows.map((b) => {
    const c = latest.get(b.id);
    return {
      id: b.id,
      name: b.name,
      beltLengthCm: Number(b.belt_length_cm),
      mine: b.created_by === scoped.userId,
      photoUrl: b.photo_path ? (urls.get(b.photo_path) ?? null) : null,
      calibration: c
        ? {
            id: c.id,
            measuredOn: c.measured_on,
            points: c.points,
            mine: c.measured_by === scoped.userId,
            calibration: {
              slope: Number(c.slope),
              intercept: Number(c.intercept),
              loadedFactor: c.loaded_factor != null ? Number(c.loaded_factor) : null,
            },
          }
        : null,
    };
  });

  return (
    <Page>
      <PageHeader title="Löpband" lead="Gruppens mätta band. Välj bandet på passet, så visas vad det ska ställas på." />
      <TreadmillPanel bands={bands} isCoach={scoped.role === "coach"} />
      <HowCalculated>
        <p>
          Bandets verkliga fart är bandets längd delat med tiden för ett varv. Appen tar tiden för varje gång
          kritstrecket passerar, och räknar fram tiden per varv ur alla passager tillsammans. Ett missat varv eller en
          dubbelknack ändrar inte resultatet.
        </p>
        <p>
          Mellan de uppmätta farterna dras en rak linje i km/h. Felet på ett band är oftast en procentsats av farten,
          ibland med en liten förskjutning, och det fångar linjen. Med tre farter eller fler syns det om någon av dem
          inte passar.
        </p>
        <p>
          Bandet går ofta något långsammare med en löpare på, eftersom varje steg bromsar det. Det fångas bara av
          kontrollmätningen med löpare. Utan den gäller tabellen tomt band.
        </p>
        <p>
          Banden är gruppens: alla kan välja alla band. Välj bandet på ett planerat pass, så visas vad bandet ska
          ställas på för passets fart. Bara då räknas också farten du skriver i kommentaren i Garmin om till verklig
          fart; annars gäller dina siffror som de står.
        </p>
      </HowCalculated>
    </Page>
  );
}
