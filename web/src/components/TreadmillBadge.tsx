/* Märket för ett pass som går på löpband (2026-11-29, begärt: "det måste
 * vara tydligt indikerat dom pass som går på band"). Ett pass går på band
 * när ett band är valt på det, eller när titeln eller beskrivningen säger
 * det. Neutral ton — det är en upplysning, ingen status. */

export const TREADMILL_TEXT = /löpband|\bband\b|treadmill/i;

/** `marked`: passet är markerat som löpbandspass (ett band valt eller
 * underlaget satt till löpband). Utan markering räcker det att texten säger
 * det. */
export function isTreadmillPass(text: string, marked: boolean): boolean {
  return marked || TREADMILL_TEXT.test(text);
}

export function TreadmillBadge({ bandName }: { bandName?: string | null }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--surface-raised)] px-2 py-0.5 text-xs font-medium text-[var(--ink-2)]">
      <svg aria-hidden viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
        <path d="M3 17h15l3-4M6 17l2-9h4" />
        <circle cx="6" cy="20" r="1" />
        <circle cx="16" cy="20" r="1" />
      </svg>
      {bandName ? `Löpband · ${bandName}` : "Löpband"}
    </span>
  );
}
