import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getScopedProfile, resolveScopedUserId, viewableAthletes } from "@/lib/auth-scope";
import { getViewMode } from "@/lib/view-mode";
import { loadLabZoneSets, loadLactateTestSteps, loadLatestLabZoneSet } from "@/lib/zone-sources";
import { legacyStepTest, loadLactateTests, type LactateTest } from "@/lib/lactate-tests";
import { Page, PageHeader } from "@/components/ui/Page";
import { EmptyState, Eyebrow, HowCalculated } from "@/components/ui/Explain";
import { CollapsibleSection } from "@/components/ui/CollapsibleSection";
import { AthleteSwitcher } from "@/components/AthleteSwitcher";
import { LactateTestCard, testMeta } from "@/components/LactateTestCard";
import { buttonClass, primaryButtonClass } from "@/components/ui/controls";
import type { ActiveStatus } from "@/components/ThresholdPanel";
import { formatDateShort } from "@/lib/format";

const dayLabel = (d: string) => `${formatDateShort(d)} ${d.slice(0, 4)}`;
/** Dagen före, som YYYY-MM-DD. */
const dayBefore = (d: string) => {
  const t = new Date(`${d}T12:00:00Z`);
  t.setUTCDate(t.getUTCDate() - 1);
  return t.toISOString().slice(0, 10);
};

/* Om ett stegtest är aktivt och när dess trösklar gäller, i klartext
 * (2026-12-15, begärt: det ska vara tydligt vilket test som är aktivt, och
 * ett nytt test gäller bara framåt). Se lib/threshold-history.ts. */
function activeInfo(t: LactateTest, activeTests: LactateTest[]): { status: ActiveStatus; text: string } {
  if (!t.active) {
    return {
      status: { kind: "inactive" },
      text: "Testets trösklar används inte. Gör det aktivt för att räkna passen mot dem från testdatumet.",
    };
  }
  const i = activeTests.findIndex((a) => a.id === t.id);
  const next = activeTests[i + 1] ?? null;
  const first = i === 0;
  const status: ActiveStatus = {
    kind: "active",
    from: t.testedOn,
    to: next ? dayBefore(next.testedOn) : null,
    nextLabel: next ? dayLabel(next.testedOn) : null,
    first,
  };
  const span = next
    ? `Trösklarna gällde ${dayLabel(t.testedOn)} – ${dayLabel(dayBefore(next.testedOn))}. Från ${dayLabel(next.testedOn)} gäller testet den dagen.`
    : `Trösklarna gäller från ${dayLabel(t.testedOn)}.`;
  return { status, text: first ? `${span} Det är det äldsta aktiva testet, så det gäller också pass före det.` : span };
}

/* Laktat (2026-11-29): löparens laktattester på en egen sida, utbrutna ur
 * Form. Stegtest överst — det är dem trösklarna kommer från — och under dem
 * laktat som mätts under vanliga pass. Se lib/lactate-tests.ts. */

export default async function LaktatPage({ searchParams }: { searchParams: Promise<{ athlete?: string }> }) {
  const { athlete: athleteParam } = await searchParams;
  const supabase = await createClient();
  const scoped = await getScopedProfile(supabase);
  if (!scoped) return null;
  const runnerMode = (await getViewMode()) === "runner";
  const userId = resolveScopedUserId(scoped, athleteParam, runnerMode);
  const athletes = viewableAthletes(scoped);
  const q = scoped.role === "coach" && !runnerMode ? `athlete=${userId}` : "";

  const [tests, zoneSet, { data: prof }, zoneSets] = await Promise.all([
    loadLactateTests(supabase, userId),
    loadLatestLabZoneSet(supabase, userId),
    supabase.from("profiles").select("lt1_hr, lt2_hr, max_hr").eq("id", userId).maybeSingle(),
    loadLabZoneSets(supabase, userId),
  ]);
  const ownZones = (t: LactateTest) => zoneSets.find((z) => z.id === t.zoneSetId) ?? null;
  /* Ett stegtest som bara finns som zonuppsättning (Aktivitus 29/9 före
     migrationen) visas ändå, ritat som de andra. Det går inte att ta bort
     härifrån: det är zonerna Form räknar med. */
  const legacySteps =
    zoneSet && zoneSet.source === "test_lactate" && !(tests ?? []).some((t) => t.zoneSetId === zoneSet.id)
      ? await loadLactateTestSteps(supabase, zoneSet.id)
      : [];
  const legacy: LactateTest[] = zoneSet && legacySteps.length > 1 ? [legacyStepTest(zoneSet, legacySteps)] : [];
  const steg = [...(tests ?? []).filter((t) => t.kind === "steg"), ...legacy].sort((a, b) =>
    b.testedOn.localeCompare(a.testedOn),
  );
  const pass = (tests ?? []).filter((t) => t.kind === "pass");
  const [latest, ...older] = steg;
  const activeTests = steg.filter((t) => t.active && !t.id.startsWith("zone-")).sort((a, b) => a.testedOn.localeCompare(b.testedOn));
  const current = activeTests[activeTests.length - 1] ?? null;
  const info = (t: LactateTest) => (t.id.startsWith("zone-") ? null : activeInfo(t, activeTests));
  const nowText =
    prof?.lt1_hr != null || prof?.lt2_hr != null
      ? `LT1 ${prof?.lt1_hr ?? "–"} och LT2 ${prof?.lt2_hr ?? "–"} slag/min${
          current
            ? current.lt1Hr === prof?.lt1_hr && current.lt2Hr === prof?.lt2_hr
              ? `, från stegtestet ${dayLabel(current.testedOn)}.`
              : `. Satta för hand under Inställningar; senaste aktiva test är ${dayLabel(current.testedOn)}.`
            : ", satta för hand under Inställningar. Inget stegtest är aktivt."
        }`
      : "Inga trösklar än. Gör ett stegtest aktivt för att passen ska räknas mot dem.";

  return (
    <Page>
      <PageHeader title="Laktat" lead="Stegtester och laktat under pass. Trösklarna kommer härifrån." />
      {scoped.role === "coach" && !runnerMode && athletes.length > 1 && (
        <AthleteSwitcher athletes={athletes} activeId={userId} viewerUserId={scoped.userId} buildHref={(id) => `/laktat?athlete=${id}`} />
      )}

      <div className="flex flex-wrap gap-2">
        <Link href={`/laktat/ny?typ=steg${q ? `&${q}` : ""}`} className={primaryButtonClass}>
          Nytt stegtest
        </Link>
        <Link href={`/laktat/ny?typ=pass${q ? `&${q}` : ""}`} className={buttonClass}>
          Laktat från ett pass
        </Link>
      </div>

      <div className="flex flex-col gap-1 rounded-[10px] px-3 py-2.5 text-sm text-[var(--ink-2)]" style={{ backgroundColor: "var(--surface-insight)" }}>
        <span className="font-semibold text-[var(--foreground)]">Trösklarna som gäller nu</span>
        <span>{nowText}</span>
        <span className="text-xs text-[var(--ink-3)]">
          Välj aktivt test under Trösklar i varje stegtest. Ett aktivt test gäller från sitt datum och framåt; pass före
          det räknas mot trösklarna som gällde då.
        </span>
      </div>

      {tests == null && legacy.length === 0 ? (
        <EmptyState title="Laktattesterna är inte på plats än">Databasen saknar tabellerna för testerna.</EmptyState>
      ) : (
        <>
          <section className="flex flex-col gap-2.5">
            <Eyebrow>{latest ? "Senaste stegtest" : "Stegtest"}</Eyebrow>
            {latest ? (
              <LactateTestCard test={latest} zoneSet={zoneSet} canDelete={!latest.id.startsWith("zone-")} active={info(latest)} ownZones={ownZones(latest)} profileMaxHr={prof?.max_hr ?? null} />
            ) : (
              <EmptyState title="Inget stegtest än">Ett stegtest ger trösklarna i puls och fart.</EmptyState>
            )}
            {older.map((t) => (
              <CollapsibleSection
                key={t.id}
                title={`Stegtest ${t.testedOn}${t.active ? " · aktivt" : ""}`}
                meta={testMeta(t)}
              >
                <LactateTestCard test={t} zoneSet={zoneSet} canDelete={!t.id.startsWith("zone-")} active={info(t)} ownZones={ownZones(t)} profileMaxHr={prof?.max_hr ?? null} />
              </CollapsibleSection>
            ))}
          </section>

          <section className="flex flex-col gap-2.5">
            <Eyebrow>Under pass</Eyebrow>
            {pass.length === 0 ? (
              <EmptyState title="Inga mätningar från pass än">
                Laktat efter några rep i ett tröskelpass visar om farten låg där den var tänkt.
              </EmptyState>
            ) : (
              pass.map((t, i) => (
                <CollapsibleSection
                  key={t.id}
                  title={`${t.activity?.name ?? "Pass"} · ${t.testedOn}`}
                  meta={testMeta(t)}
                  defaultOpen={i === 0}
                >
                  <LactateTestCard test={t} zoneSet={zoneSet} canDelete />
                </CollapsibleSection>
              ))
            )}
          </section>
        </>
      )}

      <HowCalculated>
        <p>
          Trösklarna sätts av den som tolkar testet. Appen föreslår dem ur kurvan: LT1 är sista steget där laktatet ligger
          under det lägsta värdet under testet plus 1,0 mmol/l, LT2 farten där kurvan passerar 4 mmol/l. På Aktivitus test
          29/9 gav det LT1 13,0 km/h, samma som laboratoriet, och LT2 14,5 km/h, där laboratoriet satte 15,0. Olika sätt
          att läsa en laktatkurva ger olika trösklar för samma test, så förslaget ska justeras innan det sparas.
        </p>
        <p>
          Ett aktivt test gäller från sitt datum tills nästa aktiva test. Pass före ett nytt test räknas fortfarande mot
          trösklarna som gällde då. Det äldsta aktiva testet gäller också bakåt, eftersom det inte finns något före det.
        </p>
        <p>
          Mätaren står vid varje test. Ett värde från laboratoriet och ett från gruppens TaiDoc-mätare är inte helt samma
          skala, så jämför helst tester som gjorts med samma mätare.
        </p>
        <p>
          Farten är verklig fart. På ett löpband som är mätt under Löpband räknas bandets visade fart om med bandets
          mätning; bandets egen siffra står under. På ett band som inte är mätt är farten bandets.
        </p>
      </HowCalculated>
    </Page>
  );
}
