"use client";

import { useEffect, useRef, useState } from "react";
import { buttonClass, primaryButtonClass } from "@/components/ui/controls";

/* Kamera i appen (2026-11-30, begärt): ta en bild på bandet utan att lämna
 * sidan. Bakkameran visas live; ett tryck tar bilden, som visas innan den
 * används. Bilden blir en JPEG på högst 1280 px, samma som en vald bild
 * efter förminskning (lib/resize-image.ts).
 *
 * Fungerar kameran inte (nekad, ingen kamera, osäker anslutning) står det
 * varför, och "Välj bild" bredvid är vägen runt. */

const MAX_SIDE = 1280;

export function CameraCapture({ onCapture, onClose }: { onCapture: (file: File) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [shot, setShot] = useState<{ url: string; file: File } | null>(null);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let cancelled = false;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 } },
        });
        if (cancelled) return stream.getTracks().forEach((t) => t.stop());
        if (video.current) {
          video.current.srcObject = stream;
          await video.current.play().catch(() => {});
        }
      } catch {
        setError("Kameran gick inte att starta. Tillåt kameran för sidan, eller välj en bild i stället.");
      }
    })();
    return () => {
      cancelled = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  useEffect(() => () => { if (shot) URL.revokeObjectURL(shot.url); }, [shot]);

  function take() {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    const scale = Math.min(1, MAX_SIDE / Math.max(v.videoWidth, v.videoHeight));
    const c = document.createElement("canvas");
    c.width = Math.round(v.videoWidth * scale);
    c.height = Math.round(v.videoHeight * scale);
    c.getContext("2d")?.drawImage(v, 0, 0, c.width, c.height);
    c.toBlob(
      (b) => {
        if (!b) return setError("Bilden gick inte att spara.");
        setShot({ url: URL.createObjectURL(b), file: new File([b], "band.jpg", { type: "image/jpeg" }) });
      },
      "image/jpeg",
      0.85,
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {error ? (
        <p className="text-sm text-[var(--ink-2)]">{error}</p>
      ) : (
        <div className="relative overflow-hidden rounded-[12px] bg-black">
          <video ref={video} playsInline muted className={`block w-full ${shot ? "hidden" : ""}`} />
          {shot && (
            // eslint-disable-next-line @next/next/no-img-element -- lokal förhandsvisning
            <img src={shot.url} alt="Bilden du tog" className="block w-full" />
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {!error && !shot && (
          <button type="button" className={primaryButtonClass} onClick={take}>
            Ta bilden
          </button>
        )}
        {shot && (
          <>
            <button type="button" className={primaryButtonClass} onClick={() => onCapture(shot.file)}>
              Använd bilden
            </button>
            <button type="button" className={buttonClass} onClick={() => setShot(null)}>
              Ta om
            </button>
          </>
        )}
        <button type="button" className={buttonClass} onClick={onClose}>
          Avbryt
        </button>
      </div>
    </div>
  );
}
