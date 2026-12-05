import { MAX_FILE_BYTES } from "./types";

const IS_IMAGE = /\.(png|jpe?g|webp)$/i;
const LONG_SIDE = 3000; // plenty for reading small print on a bill; phone photos are often 4000 px or more

/**
 * A photo over the size limit is shrunk on this device (nothing is uploaded) instead of being refused. Only images are touched;
 * anything that cannot be shrunk is returned unchanged so the normal size check still applies.
 */
export async function shrinkIfHuge(file: File, limit = MAX_FILE_BYTES): Promise<File> {
  if (file.size <= limit || !(file.type.startsWith("image/") || IS_IMAGE.test(file.name))) return file;
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => createImageBitmap(file));
    try {
      let long = Math.min(LONG_SIDE, Math.max(bmp.width, bmp.height));
      for (let quality = 0.9; quality >= 0.5; quality -= 0.1) {
        const scale = long / Math.max(bmp.width, bmp.height);
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(bmp.width * scale); canvas.height = Math.round(bmp.height * scale);
        const ctx = canvas.getContext("2d");
        if (!ctx) return file;
        ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", quality));
        if (blob && blob.size <= limit * 0.9) return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg", lastModified: file.lastModified });
        long = Math.round(long * 0.85); // still too big: try a smaller picture as well
      }
      return file;
    } finally { bmp.close(); }
  } catch { return file; }
}
