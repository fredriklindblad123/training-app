/* Förminskar en bild i webbläsaren innan den skickas (2026-11-29). En
 * telefonbild är 3–6 MB; servern tar emot högst 3,5 MB per anrop, och en
 * bild som bara ska visa vilket band det är behöver inte mer än 1280 px. */
export async function resizeImage(file: File, maxSide = 1280, quality = 0.8): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Bilden gick inte att läsa.");
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Bilden gick inte att spara."))), "image/jpeg", quality),
  );
}
