/**
 * Re-encodes an image through an offscreen canvas. A canvas holds only pixels, so EXIF (GPS position, camera and phone model,
 * timestamps, owner name, embedded thumbnails) and any trailing data hidden in the file are permanently dropped. The camera's
 * orientation is applied first so the picture is still the right way up. Throws if it cannot be done: an image that could not be
 * cleaned is never passed on as if it had been.
 */
const MAX_SIDE = 4096;

export async function stripImageMetadata(blob: Blob): Promise<Blob> {
  if (typeof document === "undefined" || typeof createImageBitmap === "undefined") throw new Error("This browser can't clean photo details.");
  const bmp = await createImageBitmap(blob, { imageOrientation: "from-image" });
  try {
    const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bmp.width * scale)); canvas.height = Math.max(1, Math.round(bmp.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("This browser can't clean photo details.");
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const out = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/png"));
    canvas.width = 0; canvas.height = 0; // release the pixel buffer
    if (!out) throw new Error("Couldn't clean the photo.");
    return out;
  } finally { bmp.close(); }
}
