/* Så ställer man kameran för att mäta ett löpband (2026-12-01, begärt efter
 * en mätning som avvek mycket).
 *
 * Två sätt, båda giltiga (begärt: "jag skulle föredra att man även kan mäta
 * bakifrån"). Appen läser ljusstyrkan i en remsa längs bandets rörelse och
 * räknar en topp per varv (BeltCounter). Remsans riktning väljs efter hur
 * bandet rör sig i bilden:
 *   A. Från sidan — bandet rör sig tvärs över bilden: "sida till sida".
 *   B. Bakifrån, högt och snett nedåt längs bandet — bandets ovansida rör
 *      sig mot kameran, nedåt i bilden: "upp–ner".
 * Fel riktning på remsan är den vanligaste orsaken till en avvikande
 * mätning: strecket passerar då remsan på några få bildpunkter och missas
 * eller räknas två gånger.
 *
 * Den första bilden är ritad ovanifrån, så att "från sidan" och "bakifrån"
 * syns som det de är (en sidovy gjorde att sidoplatsen såg ut som bakom).
 * Ritad i SVG med appens färger, så att den följer mörkt läge. */

const ink = "currentColor";

function Arrow({ id }: { id: string }) {
  return (
    <defs>
      <marker id={id} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
        <path d="M0 0 L8 4 L0 8 z" fill={ink} />
      </marker>
    </defs>
  );
}

function Phone({ x, y, rot = 0, label }: { x: number; y: number; rot?: number; label: string }) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${rot})`}>
      <rect x={-7} y={-12} width={14} height={24} rx={3} fill="var(--surface)" stroke="var(--foreground)" strokeWidth={2} />
      <text x={0} y={4} textAnchor="middle" fontSize="10" fontWeight={700} fill="var(--foreground)" transform={`rotate(${-rot})`}>
        {label}
      </text>
    </g>
  );
}

/** Ovanifrån: bandet, strecket och de två platserna för telefonen. */
function TopView() {
  return (
    <svg viewBox="0 0 320 190" className="w-full text-[var(--ink-2)]" role="img" aria-label="Löpbandet sett ovanifrån. Telefon A står vid sidan av bandet, 1 till 1,5 meter bort. Telefon B står bakom bandet, högt, och filmar längs bandet.">
      <Arrow id="cg-a1" />
      {/* bandet ovanifrån: framände med konsol till vänster */}
      <rect x="40" y="70" width="190" height="56" rx="6" fill="none" stroke={ink} strokeWidth={2} />
      <rect x="48" y="78" width="174" height="40" fill={ink} fillOpacity={0.16} />
      <rect x="30" y="64" width="12" height="68" rx="3" fill="none" stroke={ink} strokeWidth={2} />
      <text x="36" y="58" textAnchor="middle" fontSize="9" fill={ink}>fram</text>
      {/* streck tvärs över bandet */}
      <rect x="140" y="78" width="7" height="40" fill="var(--foreground)" />
      <text x="143" y="140" textAnchor="middle" fontSize="9" fill="var(--foreground)">streck tvärs över</text>
      {/* bandets rörelse på ovansidan: bakåt, mot B */}
      <path d="M170 98 h36" stroke={ink} strokeWidth={1.5} markerEnd="url(#cg-a1)" />
      {/* A från sidan */}
      <Phone x={135} y={172} label="A" />
      <path d="M128 160 L70 120 M142 160 L205 120" stroke="var(--foreground)" strokeOpacity={0.35} strokeDasharray="4 3" />
      <text x="160" y="182" fontSize="9" fill={ink}>från sidan, 1–1,5 m</text>
      {/* B bakifrån */}
      <Phone x={290} y={98} rot={90} label="B" />
      <path d="M278 92 L120 76 M278 104 L120 120" stroke="var(--foreground)" strokeOpacity={0.35} strokeDasharray="4 3" />
      <text x="292" y="72" textAnchor="middle" fontSize="9" fill={ink}>bakifrån,</text>
      <text x="292" y="82" textAnchor="middle" fontSize="9" fill={ink}>högt</text>
    </svg>
  );
}

/** Vad telefonen ser, från sidan (A) och bakifrån (B). */
function PhoneViews() {
  return (
    <svg viewBox="0 0 320 170" className="w-full text-[var(--ink-2)]" role="img" aria-label="A: bandet går tvärs över bilden och remsan läggs vågrätt längs bandet, välj sida till sida. B: bandet kommer mot kameran, nedåt i bilden, och remsan läggs lodrätt längs bandet, välj upp–ner.">
      <Arrow id="cg-a2" />
      {/* A */}
      <text x="80" y="12" textAnchor="middle" fontSize="10" fontWeight={700} fill="var(--foreground)">A från sidan</text>
      <rect x="10" y="20" width="140" height="110" rx="8" fill="none" stroke={ink} strokeWidth={2} />
      <rect x="16" y="62" width="128" height="26" fill={ink} fillOpacity={0.18} />
      <rect x="72" y="62" width="7" height="26" fill="var(--foreground)" />
      <rect x="22" y="70" width="116" height="10" fill="none" stroke="var(--foreground)" strokeWidth={1.5} strokeDasharray="4 3" />
      <path d="M110 108 h-40" stroke={ink} strokeWidth={1.5} markerEnd="url(#cg-a2)" />
      <text x="80" y="148" textAnchor="middle" fontSize="10" fill={ink}>välj ”sida till sida”</text>
      {/* B */}
      <text x="240" y="12" textAnchor="middle" fontSize="10" fontWeight={700} fill="var(--foreground)">B bakifrån</text>
      <rect x="170" y="20" width="140" height="110" rx="8" fill="none" stroke={ink} strokeWidth={2} />
      {/* bandet i perspektiv: smalt långt bort, brett nära */}
      <path d="M222 26 L258 26 L292 126 L188 126 Z" fill={ink} fillOpacity={0.18} />
      <path d="M201 96 L279 96 L282 104 L198 104 Z" fill="var(--foreground)" />
      <rect x="234" y="60" width="12" height="64" fill="none" stroke="var(--foreground)" strokeWidth={1.5} strokeDasharray="4 3" />
      <path d="M296 80 v40" stroke={ink} strokeWidth={1.5} markerEnd="url(#cg-a2)" />
      <text x="240" y="148" textAnchor="middle" fontSize="10" fill={ink}>välj ”upp–ner”</text>
      <text x="240" y="162" textAnchor="middle" fontSize="9" fill={ink}>remsan på bandets närmaste del</text>
    </svg>
  );
}

export function CameraGuide({ defaultOpen = false }: { defaultOpen?: boolean }) {
  return (
    <details open={defaultOpen} className="group rounded-[10px] border border-[var(--line)] text-sm">
      <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between px-3 font-medium text-[var(--foreground)] [&::-webkit-details-marker]:hidden">
        Så ställer du kameran
        <span aria-hidden className="text-[var(--ink-3)] transition-transform group-open:rotate-90">›</span>
      </summary>
      <div className="flex flex-col gap-3 border-t border-[var(--line)] px-3 py-3 text-[var(--ink-2)]">
        <TopView />
        <PhoneViews />
        <ol className="flex list-decimal flex-col gap-1.5 pl-5">
          <li>
            <strong className="text-[var(--foreground)]">Markera bandet:</strong> ett tydligt streck tvärs över hela
            bandets bredd, minst 5 cm brett. Vit krita eller ljus tejp på ett mörkt band. Bara ett streck — en fläck
            eller ett gammalt märke räknas också.
          </li>
          <li>
            <strong className="text-[var(--foreground)]">Ställ telefonen stilla,</strong> på ett stativ, en stol eller
            mot något, på ett av två sätt:
            <ul className="mt-1 flex list-disc flex-col gap-1 pl-4">
              <li>
                <strong className="text-[var(--foreground)]">A från sidan:</strong> 1–1,5 m bredvid bandet, 30–50 cm
                ovanför det och snett nedåt, så att bandets ovansida syns tvärs över bilden. Välj{" "}
                <strong className="text-[var(--foreground)]">sida till sida</strong>.
              </li>
              <li>
                <strong className="text-[var(--foreground)]">B bakifrån:</strong> bakom bandet, högt — gärna i
                axelhöjd — och snett nedåt längs bandet, så att bandet rör sig nedåt i bilden, mot dig. Välj{" "}
                <strong className="text-[var(--foreground)]">upp–ner</strong> och tryck på bandets närmaste del, inte
                där det viker runt rullen.
              </li>
            </ul>
          </li>
          <li>
            <strong className="text-[var(--foreground)]">Ljus:</strong> tänd i lokalen. I mörker sänker telefonen
            bildfrekvensen, och då missas strecket vid höga farter (appen varnar under 20 bilder/s).
          </li>
          <li>
            <strong className="text-[var(--foreground)]">Tryck i bilden där strecket passerar.</strong> Remsan ska
            ligga längs bandets rörelse, genom strecket, och inte nå utanför bandet.
          </li>
          <li>
            <strong className="text-[var(--foreground)]">Titta på kurvan innan du startar:</strong> en tydlig topp
            per varv, jämnt utspridda. Två toppar per varv eller ojämna toppar betyder att något annat räknas —
            flytta remsan, byt riktning på den, eller flytta telefonen.
          </li>
          <li>
            <strong className="text-[var(--foreground)]">Ingen i bild:</strong> ben, handdukar eller en hand som
            passerar remsan räknas som varv.
          </li>
        </ol>
        <p className="text-xs text-[var(--ink-3)]">
          En mätning som avviker mycket från de andra beror oftast på att remsan ligger åt fel håll mot bandets
          rörelse, eller på att strecket syns två gånger per varv (till exempel både på ovansidan och där bandet viker
          runt rullen). Mät om den farten.
        </p>
      </div>
    </details>
  );
}
