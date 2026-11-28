"use client";

import { smallButtonClass } from "@/components/ui/controls";
import { deleteLactateTest } from "@/app/(app)/laktat/actions";

/** Ta bort ett laktattest, efter en bekräftelse: ett test går inte att ta
 * om, och ett stegtest från laboratoriet finns ingen annanstans. */
export function DeleteLactateTest({ id }: { id: string }) {
  return (
    <form
      action={deleteLactateTest}
      onSubmit={(e) => {
        if (!window.confirm("Ta bort testet med alla mätvärden? Det går inte att ångra.")) e.preventDefault();
      }}
    >
      <input type="hidden" name="test_id" value={id} />
      <button type="submit" className={smallButtonClass}>
        Ta bort testet
      </button>
    </form>
  );
}
