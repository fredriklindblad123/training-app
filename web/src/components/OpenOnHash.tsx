"use client";

import { useEffect } from "react";

/** Öppnar en <details> när adressen pekar på den (#id) och rullar dit —
 * så att "Justera passet" landar i en öppen redigerare, inte i en stängd
 * rad längst ner på sidan. */
export function OpenOnHash({ id }: { id: string }) {
  useEffect(() => {
    const open = () => {
      if (window.location.hash !== `#${id}`) return;
      const el = document.getElementById(id);
      if (el instanceof HTMLDetailsElement) el.open = true;
      el?.scrollIntoView({ block: "start" });
    };
    open();
    window.addEventListener("hashchange", open);
    return () => window.removeEventListener("hashchange", open);
  }, [id]);
  return null;
}
