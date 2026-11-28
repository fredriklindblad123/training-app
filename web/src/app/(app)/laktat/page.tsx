import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getScopedProfile, resolveScopedUserId, viewableAthletes } from "@/lib/auth-scope";
import { getViewMode } from "@/lib/view-mode";
import { loadLactateTestSteps, loadLatestLabZoneSet } from "@/lib/zone-sources";
import { legacyStepTest, loadLactateTests, type LactateTest } from "@/lib/lactate-tests";
import { Page, PageHeader } from "@/components/ui/Page";
import { EmptyState, Eyebrow, HowCalculated } from "@/components/ui/Explain";
import { CollapsibleSection } from "@/components/ui/CollapsibleSection";
import { AthleteSwitcher } from "@/components/AthleteSwitcher";
import { LactateTestCard, testMeta } from "@/components/LactateTestCard";
import { buttonClass, primaryButtonClass } from "@/components/ui/controls";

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

  const [tests, zoneSet] = await Promise.all([loadLactateTests(supabase, userId), loadLatestLabZoneSet(supabase, userId)]);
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

      {tests == null && legacy.length === 0 ? (
        <EmptyState title="Laktattesterna är inte på plats än">Databasen saknar tabellerna för testerna.</EmptyState>
      ) : (
        <>
          <section className="flex flex-col gap-2.5">
            <Eyebrow>{latest ? "Senaste stegtest" : "Stegtest"}</Eyebrow>
            {latest ? (
              <LactateTestCard test={latest} zoneSet={zoneSet} canDelete={!latest.id.startsWith("zone-")} />
            ) : (
              <EmptyState title="Inget stegtest än">Ett stegtest ger trösklarna i puls och fart.</EmptyState>
            )}
            {older.map((t) => (
              <CollapsibleSection key={t.id} title={`Stegtest ${t.testedOn}`} meta={testMeta(t)}>
                <LactateTestCard test={t} zoneSet={zoneSet} canDelete={!t.id.startsWith("zone-")} />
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
          Trösklarna räknas inte fram av appen. De är satta av den som tolkat testet: laboratoriet, eller tränaren för
          gruppens egna tester. Olika sätt att läsa en laktatkurva ger olika trösklar för samma test.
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
