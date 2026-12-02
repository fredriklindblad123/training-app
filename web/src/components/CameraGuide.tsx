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

/** En telefon i stående format med kamerabilden. */
function PhoneFrame({ x, children, title, choice }: { x: number; children: React.ReactNode; title: string; choice: string }) {
  return (
    <g transform={`translate(${x} 0)`}>
      <text x={70} y={12} textAnchor="middle" fontSize="10" fontWeight={700} fill="var(--foreground)">
        {title}
      </text>
      <rect x={14} y={20} width={112} height={196} rx={16} fill="var(--surface)" stroke="var(--foreground)" strokeWidth={2} />
      <rect x={52} y={26} width={36} height={5} rx={2.5} fill={ink} fillOpacity={0.5} />
      {/* kamerabilden */}
      <rect x={20} y={38} width={100} height={150} rx={4} fill="#20262b" />
      <g clipPath={`url(#clip-${title.slice(0, 1)})`}>{children}</g>
      <defs>
        <clipPath id={`clip-${title.slice(0, 1)}`}>
          <rect x={20} y={38} width={100} height={150} rx={4} />
        </clipPath>
      </defs>
      <text x={70} y={204} textAnchor="middle" fontSize="9" fill={ink}>
        Bandet rör sig: <tspan fontWeight={700} fill="var(--foreground)">{choice}</tspan>
      </text>
      <text x={70} y={232} textAnchor="middle" fontSize="9" fill={ink}>
        välj ”{choice}”
      </text>
    </g>
  );
}

/** Fingret där strecket passerar. */
function Tap({ x, y }: { x: number; y: number }) {
  return (
    <g>
      <circle cx={x} cy={y} r={9} fill="none" stroke="#f5c542" strokeWidth={1.5} />
      <circle cx={x} cy={y} r={3} fill="#f5c542" />
    </g>
  );
}

/** Vad telefonen ska visa när man mäter, från sidan (A) och bakifrån (B):
 * bandet, strecket, remsan som appen ritar och var man trycker. */
function PhoneViews() {
  const belt = "#3a434a";
  const frame = "#8a949c";
  return (
    <svg viewBox="0 0 320 240" className="w-full text-[var(--ink-2)]" role="img" aria-label="Två telefonskärmar. A från sidan: bandet går tvärs över bilden med strecket lodrätt på bandet; remsan läggs vågrätt längs bandet genom strecket; välj sida till sida. B bakifrån: bandet går i perspektiv bort mot konsolen; strecket ligger tvärs över bandet nära kameran; remsan läggs lodrätt längs bandet; välj upp–ner.">
      <PhoneFrame x={10} title="A från sidan" choice="sida till sida">
        {/* konsol och räcke till vänster */}
        <path d="M30 70 L34 118" stroke={frame} strokeWidth={3} />
        <rect x={24} y={62} width={18} height={10} rx={2} fill={frame} />
        <path d="M34 92 L112 92" stroke={frame} strokeWidth={2} />
        {/* bandets ovansida (lite uppifrån) och ramens sida */}
        <path d="M28 118 L118 118 L114 134 L32 134 Z" fill={belt} />
        <rect x={30} y={134} width={86} height={9} fill={frame} />
        {/* streck över bandet och ut över kanten */}
        <path d="M74 118 L81 118 L80 134 L73 134 Z" fill="#f2f2f2" />
        <rect x={73} y={134} width={7} height={4} fill="#f2f2f2" />
        {/* remsan som appen ritar */}
        <rect x={36} y={122} width={76} height={9} fill="none" stroke="#ffffff" strokeWidth={1.5} strokeDasharray="4 2" />
        <Tap x={77} y={126} />
        <path d="M104 152 h-26" stroke="#cfd6db" strokeWidth={1.5} markerEnd="url(#cg-a2)" />
      </PhoneFrame>
      <PhoneFrame x={170} title="B bakifrån" choice="upp–ner">
        {/* konsol längst bort */}
        <rect x={56} y={46} width={28} height={10} rx={2} fill={frame} />
        {/* bandet i perspektiv: smalt bort, brett nära */}
        <path d="M58 58 L82 58 L112 186 L28 186 Z" fill={belt} />
        <path d="M58 58 L28 186 M82 58 L112 186" stroke={frame} strokeWidth={3} />
        {/* streck tvärs över bandet, nära kameran */}
        <path d="M40 146 L100 146 L102 154 L38 154 Z" fill="#f2f2f2" />
        {/* remsan som appen ritar, lodrätt längs bandet */}
        <rect x={64} y={112} width={12} height={70} fill="none" stroke="#ffffff" strokeWidth={1.5} strokeDasharray="4 2" />
        <Tap x={70} y={150} />
        <path d="M106 120 v26" stroke="#cfd6db" strokeWidth={1.5} markerEnd="url(#cg-a2)" />
      </PhoneFrame>
      <Arrow id="cg-a2" />
    </svg>
  );
}

/** Så ska kurvan under bilden se ut: en tydlig topp per varv. */
function SignalExample() {
  const peaks = Array.from({ length: 9 }, (_, i) => 18 + i * 34);
  const good = peaks.map((x) => `L${x - 4} 46 L${x} 12 L${x + 4} 46`).join(" ");
  return (
    <svg viewBox="0 0 320 60" className="w-full text-[var(--ink-2)]" role="img" aria-label="Kurvan under kamerabilden ska ha en tydlig topp per varv, jämnt utspridda.">
      <rect x={0} y={0} width={320} height={56} rx={6} fill={ink} fillOpacity={0.08} />
      <path d={`M6 46 ${good} L314 46`} fill="none" stroke="var(--foreground)" strokeWidth={1.5} />
      <text x={314} y={10} textAnchor="end" fontSize="9" fill={ink}>
        en topp per varv
      </text>
    </svg>
  );
}

export function CameraGuide({ defaultOpen = false, bare = false }: { defaultOpen?: boolean; bare?: boolean }) {
  // bare: bara innehållet, i mätningens eget hjälplager (BeltCounter).
  const body = <GuideBody />;
  if (bare) return <div className="flex flex-col gap-3 text-sm text-[var(--ink-2)]">{body}</div>;
  return (
    <details open={defaultOpen} className="group rounded-[10px] border border-[var(--line)] text-sm">
      <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between px-3 font-medium text-[var(--foreground)] [&::-webkit-details-marker]:hidden">
        Så ställer du kameran
        <span aria-hidden className="text-[var(--ink-3)] transition-transform group-open:rotate-90">›</span>
      </summary>
      <div className="flex flex-col gap-3 border-t border-[var(--line)] px-3 py-3 text-[var(--ink-2)]">
        {body}
      </div>
    </details>
  );
}

function GuideBody() {
  return (
    <>
    <TopView />
    <PhoneViews />
    <SignalExample />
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
    </>
  );
}
