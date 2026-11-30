"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { smallButtonClass } from "@/components/ui/controls";
import { CameraCapture } from "@/components/CameraCapture";
import { resizeImage } from "@/lib/resize-image";
import { uploadTreadmillPhoto } from "@/app/(app)/lopband/actions";

/** Välj en bild på bandet: ta den med kameran i appen eller välj ur
 * biblioteket. Används både för ett nytt band och för ett som finns. */
export function PhotoPicker({
  onPick,
  disabled = false,
  hasPhoto = false,
}: {
  onPick: (file: File) => void;
  disabled?: boolean;
  hasPhoto?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [camera, setCamera] = useState(false);
  if (camera) {
    return (
      <div className="w-full">
        <CameraCapture
          onCapture={(f) => {
            setCamera(false);
            onPick(f);
          }}
          onClose={() => setCamera(false)}
        />
      </div>
    );
  }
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
          if (file) onPick(file);
        }}
      />
      <button type="button" className={smallButtonClass} disabled={disabled} onClick={() => setCamera(true)}>
        {hasPhoto ? "Ta ny bild" : "Ta bild"}
      </button>
      <button type="button" className={smallButtonClass} disabled={disabled} onClick={() => input.current?.click()}>
        Välj bild
      </button>
    </>
  );
}

/** Bild på ett band som finns: förminskas och laddas upp direkt. */
export function BandPhotoButton({ treadmillId, hasPhoto }: { treadmillId: string; hasPhoto: boolean }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  return (
    <>
      <PhotoPicker
        hasPhoto={hasPhoto}
        disabled={pending}
        onPick={(file) => {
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
      {pending && <span className="text-xs text-[var(--ink-3)]">Laddar upp…</span>}
      {error && <span className="text-xs text-[var(--ink-3)]">{error}</span>}
    </>
  );
}
