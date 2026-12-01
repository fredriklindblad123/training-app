"use client";

/** Ta bort ett planerat pass från dagvyn, efter en bekräftelse (2026-12-01,
 * begärt). Gäller bara den här löparens pass; repgrupperna följer med
 * (on delete cascade). Ett sparat laktattest finns kvar på Laktat-sidan,
 * bara utan koppling till passet. */
export function DeletePlannedPass({
  id,
  action,
  lactateTest = false,
}: {
  id: string;
  action: (formData: FormData) => void;
  lactateTest?: boolean;
}) {
  return (
    <form
      action={action}
      onSubmit={(e) => {
        const msg = lactateTest
          ? "Ta bort det planerade laktattestet? Ett sparat test finns kvar på Laktat-sidan."
          : "Ta bort det planerade passet? Det går inte att ångra.";
        if (!window.confirm(msg)) e.preventDefault();
      }}
    >
      <input type="hidden" name="workout_id" value={id} />
      <button type="submit" className="text-sm text-[var(--ink-2)] underline-offset-2 hover:underline">
        {lactateTest ? "Ta bort laktattestet" : "Ta bort passet"}
      </button>
    </form>
  );
}
