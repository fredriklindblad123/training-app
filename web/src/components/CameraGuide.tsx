/* Så ställer man kameran för att mäta ett löpband (2026-12-01, begärt efter
 * en mätning som avvek mycket: "testade att mäta från sidan och bakifrån,
 * oklart om jag gjorde rätt").
 *
 * Varför från sidan. Appen läser ljusstyrkan i en remsa längs bandets
 * rörelse och räknar en topp per varv (BeltCounter). Från sidan rör sig
 * bandet tvärs över bilden: strecket syns över hela bandets ovansida, lika
 * stort hela vägen, och remsan kan läggas längs det. Bakifrån rör sig bandet
 * mot och från kameran: strecket syns bara en kort stund, krymper med
 * avståndet och glider snett i bilden — det missas lätt, eller räknas två
 * gånger när det också syns på bandets undersida.
 *
 * Bilderna är ritade i SVG med appens färger, så att de följer mörkt läge. */

const ink = "currentColor";

function SideView() {
  return (
    <svg viewBox="0 0 320 150" className="w-full text-[var(--ink-2)]" role="img" aria-label="Telefonen står bredvid bandet, 30 till 50 centimeter ovanför bandets ovansida och 1 till 1,5 meter bort, och filmar snett nedåt mot bandet.">
      {/* golv */}
      <line x1="6" y1="132" x2="314" y2="132" stroke={ink} strokeOpacity={0.4} />
      {/* löpband från sidan */}
      <rect x="20" y="92" width="170" height="14" rx="7" fill="none" stroke={ink} strokeWidth={2} />
      <line x1="28" y1="106" x2="40" y2="132" stroke={ink} strokeWidth={2} />
      <line x1="180" y1="106" x2="170" y2="132" stroke={ink} strokeWidth={2} />
      {/* konsol */}
      <line x1="30" y1="92" x2="22" y2="40" stroke={ink} strokeWidth={2} />
      <rect x="10" y="30" width="34" height="12" rx="3" fill="none" stroke={ink} strokeWidth={2} />
      {/* kritstreck på bandets ovansida */}
      <rect x="112" y="88" width="7" height="6" fill="var(--foreground)" />
      <text x="115" y="122" textAnchor="middle" fontSize="10" fill="var(--foreground)">streck</text>
      {/* bandets rörelse */}
      <path d="M160 84 h-30" stroke={ink} strokeWidth={1.5} markerEnd="url(#cg-arrow)" />
      {/* stativ och telefon */}
      <line x1="272" y1="132" x2="272" y2="66" stroke={ink} strokeWidth={2} />
      <line x1="262" y1="132" x2="272" y2="112" stroke={ink} strokeWidth={1.5} />
      <line x1="282" y1="132" x2="272" y2="112" stroke={ink} strokeWidth={1.5} />
      <rect x="264" y="46" width="16" height="26" rx="3" fill="var(--surface)" stroke="var(--foreground)" strokeWidth={2} />
      {/* synfält, snett nedåt mot bandets ovansida */}
      <path d="M264 56 L60 86 M264 66 L190 104" stroke="var(--foreground)" strokeOpacity={0.35} strokeDasharray="4 3" />
      {/* höjd över bandet */}
      <path d="M298 92 V58" stroke={ink} strokeOpacity={0.6} markerStart="url(#cg-arrow)" markerEnd="url(#cg-arrow)" />
      {/* avstånd */}
      <path d="M190 142 H264" stroke={ink} strokeOpacity={0.6} markerStart="url(#cg-arrow)" markerEnd="url(#cg-arrow)" />
      <text x="227" y="150" textAnchor="middle" fontSize="10" fill={ink}>1–1,5 m</text>
      <text x="314" y="38" textAnchor="end" fontSize="10" fill={ink}>30–50 cm över bandet</text>
      <defs>
        <marker id="cg-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M0 0 L8 4 L0 8 z" fill={ink} />
        </marker>
      </defs>
    </svg>
  );
}

function PhoneView() {
  return (
    <svg viewBox="0 0 320 150" className="w-full text-[var(--ink-2)]" role="img" aria-label="I telefonens bild går bandet tvärs över, strecket står lodrätt på bandet, och remsan läggs längs bandet genom strecket.">
      {/* telefonens bild */}
      <rect x="20" y="10" width="280" height="130" rx="10" fill="none" stroke={ink} strokeWidth={2} />
      {/* bandets ovansida */}
      <rect x="28" y="62" width="264" height="34" fill={ink} fillOpacity={0.18} />
      {/* streck tvärs över bandet */}
      <rect x="150" y="62" width="9" height="34" fill="var(--foreground)" />
      {/* remsan längs bandet */}
      <rect x="40" y="73" width="240" height="12" fill="none" stroke="var(--foreground)" strokeWidth={1.5} strokeDasharray="5 3" />
      <text x="160" y="56" textAnchor="middle" fontSize="10" fill="var(--foreground)">tryck här, där strecket passerar</text>
      <text x="160" y="112" textAnchor="middle" fontSize="10" fill={ink}>remsan längs bandet = välj ”sida till sida”</text>
      <path d="M210 128 h-60" stroke={ink} strokeWidth={1.5} markerEnd="url(#cg-arrow2)" />
      <text x="218" y="131" fontSize="10" fill={ink}>bandet rör sig</text>
      <defs>
        <marker id="cg-arrow2" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M0 0 L8 4 L0 8 z" fill={ink} />
        </marker>
      </defs>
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
        <SideView />
        <PhoneView />
        <ol className="flex list-decimal flex-col gap-1.5 pl-5">
          <li>
            <strong className="text-[var(--foreground)]">Markera bandet:</strong> ett tydligt streck tvärs över hela
            bandets bredd och ut över kanten mot kameran, minst 5 cm brett. Vit krita eller ljus tejp på ett mörkt band. Bara ett streck — en fläck
            eller ett gammalt märke räknas också.
          </li>
          <li>
            <strong className="text-[var(--foreground)]">Filma från sidan,</strong> inte bakifrån. Telefonen står
            stilla på ett stativ, en stol eller mot något, 1–1,5 m bort och 30–50 cm ovanför bandet, riktad snett
            nedåt så att bandets ovansida syns. Exakt i bandets höjd ser telefonen bara kanten. Hela bandet ska
            synas tvärs över bilden.
          </li>
          <li>
            <strong className="text-[var(--foreground)]">Ljus:</strong> tänd i lokalen. I mörker sänker telefonen
            bildfrekvensen, och då missas strecket vid höga farter (appen varnar under 20 bilder/s).
          </li>
          <li>
            <strong className="text-[var(--foreground)]">Tryck i bilden där strecket passerar</strong> och välj{" "}
            <strong className="text-[var(--foreground)]">sida till sida</strong>. Remsan ska ligga längs bandet, genom
            strecket, och inte nå utanför bandet.
          </li>
          <li>
            <strong className="text-[var(--foreground)]">Titta på kurvan innan du startar:</strong> en tydlig topp
            per varv, jämnt utspridda. Två toppar per varv eller ojämna toppar betyder att något annat räknas —
            flytta remsan eller telefonen.
          </li>
          <li>
            <strong className="text-[var(--foreground)]">Ingen i bild:</strong> ben, handdukar eller en hand som
            passerar remsan räknas som varv.
          </li>
        </ol>
        <p className="text-xs text-[var(--ink-3)]">
          Varför inte bakifrån: där rör sig bandet mot och från kameran, så strecket syns bara en kort stund, krymper
          och glider snett i bilden. Det missas lätt eller räknas två gånger. En mätning som avviker mycket från de
          andra kommer oftast därifrån — mät om den farten från sidan.
        </p>
      </div>
    </details>
  );
}
