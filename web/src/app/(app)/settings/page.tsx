import Link from "next/link";
import { signOut } from "@/app/login/actions";
import { createClient } from "@/lib/supabase/server";
import {
  connectGarmin,
  syncGarminNow,
  saveThresholds,
  saveGoal,
  addAthlete,
  removeAthlete,
  handleSignupRequest,
  changePassword,
} from "./actions";
import { getScopedProfile } from "@/lib/auth-scope";
import { LT2_SOURCE_LABELS } from "@/lib/threshold-test";
import { GOAL_EVENTS } from "@/lib/race-pace";
import { formatDateTime } from "@/lib/format";
import { buttonClass, fieldClass, primaryButtonClass } from "@/components/ui/controls";
import { WatchTokenRow } from "@/components/WatchTokenRow";

const ATHLETE_ADDED_LABEL: Record<string, string> = {
  linked: "Löparen kopplad — hittar redan ett konto på den e-posten.",
  invited: "Inbjudan sparad. Löparen kopplas automatiskt nästa gång du lägger till samma e-post, när kontot finns.",
};

const STATUS_LABEL: Record<string, string> = {
  connected: "Ansluten",
  needs_reauth: "Behöver återanslutas",
  error: "Fel vid senaste synk",
};

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{
    error?: string;
    athleteAdded?: string;
    password?: string;
    passwordError?: string;
  }>;
}) {
  const { error, athleteAdded, password, passwordError } = await searchParams;
  const supabase = await createClient();
  const scoped = await getScopedProfile(supabase);
  /* Scopad till den inloggade, av samma skäl som profilfrågan nedan: RLS
   * låter en coach läsa sina löpares Garmin-status, så ett oscopat select
   * gav coachens rad plus en per löpare, och .maybeSingle() svarade null.
   * Sidan visade då "Inget Garmin-konto anslutet än" för en coach vars
   * koppling fungerade (2026-11-28). */
  const { data: connection } = scoped
    ? await supabase
        .from("garmin_connections")
        .select("status, last_synced_at, last_error")
        .eq("user_id", scoped.userId)
        .maybeSingle()
    : { data: null };
  const { data: signupRequests } =
    scoped?.role === "coach"
      ? await supabase
          .from("signup_requests")
          .select("id, full_name, email, birth_year, guardian_name, guardian_email, note, created_at")
          .eq("status", "vantar")
          .order("created_at")
      : { data: null };
  /* Frågan MÅSTE scopas till den egna raden. RLS låter en coach läsa sina
   * länkade löpares profiler ("profiles: coach läser länkad löpares rad"), så
   * ett oscopat select returnerar coachens rad plus en per adept — och
   * .maybeSingle() svarar då med null, inte med den första raden. Följden var
   * att hela formuläret på den här sidan stod tomt för varje coach, även när
   * värdena fanns sparade. scoped.userId är redan hämtat, så det kostar
   * ingen extra rundtur. */
  const { data: profile } = scoped
    ? await supabase
        .from("profiles")
        .select(
          "lt1_hr, lt2_hr, threshold_hr_low, threshold_hr_high, max_hr, lt2_source, lt2_measured_on, goal_event, goal_seconds",
        )
        .eq("id", scoped.userId)
        .maybeSingle()
    : { data: null };

  // K8: ett fälttest är en uppskattning, ett laktattest en mätning — visa
  // alltid vilket ett sparat LT2 bygger på, aldrig som en anonym siffra.
  const lt2SourceLabel = profile?.lt2_source
    ? [
        LT2_SOURCE_LABELS[profile.lt2_source] ?? profile.lt2_source,
        profile.lt2_measured_on,
      ]
        .filter(Boolean)
        .join(" ")
    : null;

  /* Klocknycklar för IFK-urtavlan: den inloggade själv, och för en tränare
   * även adepterna — det är tränaren som bygger urtavlorna och kopierar
   * över dem med USB. */
  const watchPeople = scoped
    ? [
        { id: scoped.userId, name: "Du själv" },
        ...(scoped.role === "coach"
          ? scoped.linkedAthletes.map((a) => ({ id: a.id, name: a.fullName ?? "Namnlös löpare" }))
          : []),
      ]
    : [];
  const { data: watchRows } =
    watchPeople.length > 0
      ? await supabase
          .from("watch_tokens")
          .select("user_id, created_at, last_used_at")
          .in(
            "user_id",
            watchPeople.map((w) => w.id),
          )
      : { data: [] };
  const watchByUser = new Map(
    ((watchRows ?? []) as { user_id: string; created_at: string; last_used_at: string | null }[]).map(
      (r) => [r.user_id, r],
    ),
  );

  const goalSeconds = profile?.goal_seconds != null ? Number(profile.goal_seconds) : null;
  const goalTimeValue =
    goalSeconds != null
      ? `${Math.floor(goalSeconds / 60)}:${(goalSeconds % 60).toFixed(2).padStart(5, "0")}`.replace(
          /\.00$/,
          "",
        )
      : "";

  return (
    <div className="flex flex-1 flex-col gap-8 px-4 py-6 sm:px-6 sm:py-8">
      <h1 className="display text-[2rem] leading-[1.08] font-bold text-[var(--foreground)]">
        Inställningar
      </h1>

      <section className="flex flex-col gap-3">
        <h2 className="display text-xl leading-tight font-semibold text-[var(--foreground)]">
          Träningsdagboken
        </h2>
        <p className="max-w-3xl text-sm text-[var(--ink-2)]">
          Skicka in dagboken som PDF när du vill. Hela filen går bra — dagar som redan finns känns igen.
        </p>
        <Link href="/dagbok" className={buttonClass}>
          Skicka in dagboken
        </Link>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="display text-xl leading-tight font-semibold text-[var(--foreground)]">
          Löpband
        </h2>
        <p className="max-w-3xl text-sm text-[var(--ink-2)]">
          Mät bandets verkliga fart med kameran eller genom att knacka, så att tröskelfarten på bandet blir rätt.
        </p>
        <Link href="/lopband" className={buttonClass}>
          Mät och välj band
        </Link>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="display text-xl leading-tight font-semibold text-[var(--foreground)]">
          Garmin-koppling
        </h2>
        <p className="mt-1 max-w-3xl text-sm text-[var(--ink-2)]">
          Anslut ditt Garmin-konto för att automatiskt synka träningspass. Passen
          hämtas dagligen, eller när du klickar &quot;Synka nu&quot;.
        </p>

        {error && <p className="text-sm text-red-600">{error}</p>}

        {connection && (
          <div className="flex flex-col gap-3 rounded-lg border border-[var(--line)] bg-[var(--surface)] p-4">
            <div className="text-sm">
              Status:{" "}
              <span className="font-medium text-[var(--foreground)]">
                {STATUS_LABEL[connection.status] ?? connection.status}
              </span>
            </div>
            {connection.last_synced_at && (
              <div className="text-sm text-[var(--ink-3)]">
                Senast synkad: {formatDateTime(connection.last_synced_at)}
              </div>
            )}
            {connection.last_error && (
              <div className="text-sm text-red-600">{connection.last_error}</div>
            )}
            {connection.status === "needs_reauth" && (
              <p className="text-sm text-amber-600 dark:text-amber-400">
                Garmin-inloggningen har slutat fungera (t.ex. efter att Garmin
                ändrat sitt inloggningsflöde) — anslut på nytt nedan.
              </p>
            )}
            <form action={syncGarminNow}>
              <button
                type="submit"
                className={primaryButtonClass}
              >
                Synka nu
              </button>
            </form>
          </div>
        )}
        {!connection && (
          <p className="text-sm text-[var(--ink-3)]">
            Inget Garmin-konto anslutet än.
          </p>
        )}

        <form
          action={connectGarmin}
          className="flex flex-col gap-3 rounded-lg border border-[var(--line)] bg-[var(--surface)] p-4 sm:max-w-sm"
        >
          <label className="flex flex-col gap-1 text-sm">
            Garmin-e-post
            <input
              type="email"
              name="garmin_email"
              required
              className={fieldClass}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Garmin-lösenord
            <input
              type="password"
              name="garmin_password"
              required
              className={fieldClass}
            />
          </label>
          <p className="text-xs text-[var(--ink-3)]">
            Lösenordet sparas aldrig — bara en inloggningssession som förnyas
            automatiskt vid varje synk.
          </p>
          <button
            type="submit"
            className={buttonClass}
          >
            {connection ? "Anslut på nytt" : "Anslut Garmin"}
          </button>
        </form>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="display text-xl leading-tight font-semibold text-[var(--foreground)]">
          Personligt tröskelband
        </h2>
        <p className="mt-1 max-w-3xl text-sm text-[var(--ink-2)]">
          Garmins autozoner är en gissning baserad på ålder och maxpuls —
          Andreas Almgren styr istället tröskelträning mot ett eget kalibrerat
          pulsband (för honom 167–178 slag/min), satt utifrån vad ett
          laktattest faktiskt visar. Fyll i vad du vet; resten kan lämnas tomt
          tills ett test finns.
        </p>
        <form
          action={saveThresholds}
          className="grid grid-cols-2 gap-3 rounded-lg border border-[var(--line)] bg-[var(--surface)] p-4 sm:max-w-lg sm:grid-cols-3"
        >
          <label className="flex flex-col gap-1 text-sm">
            Tröskelband låg
            <input
              type="number"
              min="0"
              name="threshold_hr_low"
              defaultValue={profile?.threshold_hr_low ?? ""}
              className={fieldClass}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Tröskelband hög
            <input
              type="number"
              min="0"
              name="threshold_hr_high"
              defaultValue={profile?.threshold_hr_high ?? ""}
              className={fieldClass}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Maxpuls
            <input
              type="number"
              min="0"
              name="max_hr"
              defaultValue={profile?.max_hr ?? ""}
              className={fieldClass}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            LT1 (aerob tröskel)
            <input
              type="number"
              min="0"
              name="lt1_hr"
              defaultValue={profile?.lt1_hr ?? ""}
              className={fieldClass}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            LT2 (anaerob tröskel)
            <input
              type="number"
              min="0"
              name="lt2_hr"
              defaultValue={profile?.lt2_hr ?? ""}
              className={fieldClass}
            />
            {lt2SourceLabel && (
              <span className="text-xs text-[var(--ink-3)]">{lt2SourceLabel}</span>
            )}
          </label>
          <div className="col-span-2 sm:col-span-3">
            <button
              type="submit"
              className={primaryButtonClass}
            >
              Spara tröskelband
            </button>
          </div>
        </form>
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="display text-xl leading-tight font-semibold text-[var(--foreground)]">
          Måltid
        </h2>
        <p className="max-w-3xl text-sm text-[var(--ink-2)]">
          Vad du siktar mot på din huvudgren. Fartbanden i Form-vyns växeldiagram härleds ur
          måltiden — träningsfarter ska utgå från vad du siktar mot, inte från vad du redan
          sprungit. Utan mål används ditt bästa resultat de senaste två åren i stället, och har du
          inga resultat går fartvyn inte att visa.
        </p>
        <form action={saveGoal} className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <label className="flex flex-col gap-1 text-sm">
            Gren
            <select name="goal_event" defaultValue={profile?.goal_event ?? ""} className={fieldClass}>
              <option value="">— ingen —</option>
              {GOAL_EVENTS.map((e) => (
                <option key={e} value={e}>
                  {e}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Måltid
            <input
              type="text"
              inputMode="decimal"
              name="goal_time"
              placeholder="4:32"
              defaultValue={goalTimeValue}
              className={fieldClass}
            />
            <span className="text-xs text-[var(--ink-3)]">mm:ss eller sekunder</span>
          </label>
          <div className="col-span-2 flex items-end sm:col-span-1">
            <button type="submit" className={primaryButtonClass}>
              Spara mål
            </button>
          </div>
        </form>
      </section>

      {watchPeople.length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className="display text-xl leading-tight font-semibold text-[var(--foreground)]">
            Klocka
          </h2>
          <p className="max-w-3xl text-sm text-[var(--ink-2)]">
            IFK-urtavlan för Garmin visar emblemet, tiden och dagens pass. Varje klocka behöver en
            egen nyckel, som byggs in i urtavlan innan den kopieras över med USB. En ny nyckel
            ersätter den gamla.
          </p>
          <ul className="flex flex-col gap-2">
            {watchPeople.map((w) => (
              <WatchTokenRow
                key={w.id}
                userId={w.id}
                name={w.name}
                createdAt={watchByUser.get(w.id)?.created_at ?? null}
                lastUsedAt={watchByUser.get(w.id)?.last_used_at ?? null}
              />
            ))}
          </ul>
        </section>
      )}

      {scoped?.role === "coach" && (signupRequests ?? []).length > 0 && (
        <section className="flex flex-col gap-3">
          <h2 className="display text-xl leading-tight font-semibold text-[var(--foreground)]">
            Kontoförfrågningar ({(signupRequests ?? []).length})
          </h2>
          <p className="max-w-3xl text-sm text-[var(--ink-2)]">
            Skickade från inloggningssidan. Ett godkännande lägger adressen i listan över tillåtna
            registreringar — personen skapar sedan kontot själv med eget lösenord. Appen skapar
            aldrig inloggningar åt någon.
          </p>
          <ul className="flex flex-col gap-2">
            {(signupRequests ?? []).map((r) => (
              <li
                key={r.id as string}
                className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-[var(--line)] bg-[var(--surface)] p-3"
              >
                <div className="min-w-0 flex-1 text-sm">
                  <p className="font-medium text-[var(--foreground)]">
                    {r.full_name as string}{" "}
                    <span className="font-normal text-[var(--ink-3)]">{r.email as string}</span>
                  </p>
                  <p className="mt-0.5 text-[var(--ink-2)]">
                    {r.birth_year ? `Född ${r.birth_year}. ` : ""}
                    Målsman: {(r.guardian_name as string | null) ?? "ej angiven"}
                    {r.guardian_email ? ` (${r.guardian_email as string})` : ""}. Samtycke lämnat.
                  </p>
                  {r.note ? (
                    <p className="mt-1 text-[var(--ink-2)] italic">{r.note as string}</p>
                  ) : null}
                </div>
                <div className="flex gap-2">
                  <form action={handleSignupRequest}>
                    <input type="hidden" name="request_id" value={r.id as string} />
                    <input type="hidden" name="decision" value="godkand" />
                    <button
                      type="submit"
                      className="rounded bg-[var(--foreground)] px-3 py-1 text-sm text-[var(--background)] hover:opacity-90"
                    >
                      Godkänn
                    </button>
                  </form>
                  <form action={handleSignupRequest}>
                    <input type="hidden" name="request_id" value={r.id as string} />
                    <input type="hidden" name="decision" value="avvisad" />
                    <button
                      type="submit"
                      className="rounded border border-[var(--line)] px-3 py-1 text-sm hover:bg-[var(--surface-raised)]"
                    >
                      Avvisa
                    </button>
                  </form>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {scoped?.role === "coach" && (
        <section className="flex flex-col gap-3">
          <h2 className="display text-xl leading-tight font-semibold text-[var(--foreground)]">
            Löpare du coachar
          </h2>
          <p className="mt-1 max-w-3xl text-sm text-[var(--ink-2)]">
            Lägg till en löpares e-post. Har hen redan ett konto kopplas ni direkt; annars
            sparas en inbjudan — lägg till samma e-post igen när löparen har signat upp, så
            kopplas ni då.
          </p>

          {athleteAdded && ATHLETE_ADDED_LABEL[athleteAdded] && (
            <p className="text-sm text-emerald-700 dark:text-emerald-400">
              {ATHLETE_ADDED_LABEL[athleteAdded]}
            </p>
          )}

          {scoped.linkedAthletes.length > 0 && (
            <ul className="flex flex-col gap-2">
              {scoped.linkedAthletes.map((a) => (
                <li
                  key={a.id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-[var(--line)] px-3 py-2 text-sm"
                >
                  <span className="text-[var(--foreground)]">
                    {a.fullName ?? "Namnlös löpare"}
                  </span>
                  <form action={removeAthlete}>
                    <input type="hidden" name="athlete_id" value={a.id} />
                    <button
                      type="submit"
                      className="text-xs text-[var(--ink-3)] hover:text-red-600 dark:hover:text-red-400"
                    >
                      Ta bort
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          )}

          <form
            action={addAthlete}
            className="flex flex-wrap items-end gap-3 rounded-lg border border-[var(--line)] bg-[var(--surface)] p-4 sm:max-w-sm"
          >
            <label className="flex flex-1 flex-col gap-1 text-sm">
              Löparens e-post
              <input
                type="email"
                name="athlete_email"
                required
                className={fieldClass}
              />
            </label>
            <button
              type="submit"
              className={buttonClass}
            >
              Lägg till
            </button>
          </form>
        </section>
      )}

      <section id="losenord" className="flex scroll-mt-20 flex-col gap-3">
        <h2 className="display text-xl leading-tight font-semibold text-[var(--foreground)]">
          Byt lösenord
        </h2>
        <p className="max-w-3xl text-sm text-[var(--ink-2)]">
          Lösenordet du loggar in i Träningsnavet med. Minst 8 tecken.
        </p>

        {password === "changed" && (
          <p className="text-sm text-emerald-700 dark:text-emerald-400">
            Lösenordet är bytt. Använd det nya nästa gång du loggar in.
          </p>
        )}
        {passwordError && <p className="text-sm text-red-600">{passwordError}</p>}

        <form
          action={changePassword}
          className="flex flex-col gap-3 rounded-lg border border-[var(--line)] bg-[var(--surface)] p-4 sm:max-w-sm"
        >
          <label className="flex flex-col gap-1 text-sm">
            Nuvarande lösenord
            <input
              type="password"
              name="current_password"
              autoComplete="current-password"
              required
              className={fieldClass}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Nytt lösenord
            <input
              type="password"
              name="new_password"
              autoComplete="new-password"
              minLength={8}
              required
              className={fieldClass}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Nytt lösenord igen
            <input
              type="password"
              name="repeat_password"
              autoComplete="new-password"
              minLength={8}
              required
              className={fieldClass}
            />
          </label>
          <button type="submit" className={buttonClass}>
            Byt lösenord
          </button>
        </form>
      </section>

      {/* Utloggningen bor här sedan 2026-11-21. Toppraden fick plats för
          kugghjulet till den här sidan i stället — sju runda knappar gick
          inte in på 390 px. */}
      <section className="flex flex-col gap-3">
        <h2 className="display text-xl leading-tight font-semibold text-[var(--foreground)]">Logga ut</h2>
        <form action={signOut}>
          <button type="submit" className={buttonClass}>
            Logga ut
          </button>
        </form>
      </section>
    </div>
  );
}
