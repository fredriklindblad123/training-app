"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { smallButtonClass } from "@/components/ui/controls";
import { resizeImage } from "@/lib/resize-image";
import { uploadTreadmillPhoto } from "@/app/(app)/lopband/actions";

/** Bild på ett band: ta med kameran eller välj ur biblioteket. Förminskas
 * innan den skickas. Bara den som lagt in bandet kan byta bilden. */
export function BandPhotoButton({ treadmillId, hasPhoto }: { treadmillId: string; hasPhoto: boolean }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  return (
    <>
      <input
        ref={input}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (!file) return;
          setError(null);
          start(async () => {
            try {
              const blob = await resizeImage(file);
              const fd = new FormData();
              fd.set("treadmill_id", treadmillId);
              fd.set("photo", new File([blob], "band.jpg", { type: "image/jpeg" }));
              const res = await uploadTreadmillPhoto(fd);
              if (!res.ok) return setError(res.error);
              router.refresh();
            } catch {
              setError("Bilden gick inte att läsa.");
            }
          });
        }}
      />
      <button type="button" className={smallButtonClass} disabled={pending} onClick={() => input.current?.click()}>
        {pending ? "Laddar upp…" : hasPhoto ? "Byt bild" : "Lägg till bild"}
      </button>
      {error && <span className="text-xs text-[var(--ink-3)]">{error}</span>}
    </>
  );
}
