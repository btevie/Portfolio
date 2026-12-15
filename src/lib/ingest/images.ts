/**
 * Camera and scan formats. PNG, JPEG and WebP go straight to the text reader. HEIC/HEIF, TIFF and BMP are drawn to a PNG on this device
 * when the browser can open them; when it can't, the message says exactly what to do instead of failing silently.
 */
export type ImageKind = "png" | "jpeg" | "webp" | "heic" | "tiff" | "bmp" | "unknown";

export function sniffImage(b: Uint8Array): ImageKind {
  const is = (sig: number[], at = 0) => sig.every((v, i) => b[at + i] === v);
  const ascii = (s: string, at: number) => [...s].every((c, i) => b[at + i] === c.charCodeAt(0));
  if (is([0x89, 0x50, 0x4e, 0x47])) return "png";
  if (is([0xff, 0xd8, 0xff])) return "jpeg";
  if (ascii("RIFF", 0) && ascii("WEBP", 8)) return "webp";
  if (ascii("ftyp", 4) && /^(heic|heix|hevc|hevx|heim|heis|mif1|msf1|heif|avif)$/.test(String.fromCharCode(...b.subarray(8, 12)))) return "heic";
  if ((is([0x49, 0x49, 0x2a, 0x00]) || is([0x4d, 0x4d, 0x00, 0x2a])) ) return "tiff";
  if (ascii("BM", 0)) return "bmp";
  return "unknown";
}

/** How many pages (image directories) a TIFF holds. Bounded, and 1 when the structure can't be followed. */
export function tiffPages(data: ArrayBuffer): number {
  const v = new DataView(data);
  if (v.byteLength < 8) return 1;
  const le = v.getUint16(0) === 0x4949;
  if (v.getUint16(2, le) !== 42) return 1;
  let n = 0;
  for (let at = v.getUint32(4, le); at > 0 && at + 2 <= v.byteLength && n < 500; n++) {
    const entries = v.getUint16(at, le), next = at + 2 + entries * 12;
    if (next + 4 > v.byteLength) { n++; break; }
    at = v.getUint32(next, le);
  }
  return Math.max(1, n);
}

export const CONVERT_HELP: Record<string, string> = {
  heic: "Your browser can't open HEIC/HEIF photos. On iPhone choose Settings, Camera, Formats, Most Compatible, or share the photo as JPEG. On a Mac, open it in Preview and use File, Export, JPEG. Or open Overbill in Safari, which can read HEIC.",
  tiff: "Your browser can't open TIFF scans. Save or export the scan as PDF, PNG or JPEG (Preview on a Mac, Photos or Paint on Windows, or your scanner's app), then add it again.",
  bmp: "Your browser can't open this BMP image. Save it as PNG or JPEG and add it again.",
};

export type Decoder = (blob: Blob) => Promise<Blob>;
export const MAX_IMAGE_SIDE = 4000;

/** Browser decoder: draws the image on a canvas and returns a PNG. Throws when the browser has no codec for it. */
export const browserDecode: Decoder = async (blob) => {
  if (typeof createImageBitmap !== "function") throw new Error("no decoder");
  const bmp = await createImageBitmap(blob);
  const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * scale)), h = Math.max(1, Math.round(bmp.height * scale));
  const canvas: HTMLCanvasElement | OffscreenCanvas = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(w, h) : Object.assign(document.createElement("canvas"), { width: w, height: h });
  const ctx = canvas.getContext("2d") as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!ctx) throw new Error("no canvas");
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close?.();
  const out = canvas instanceof OffscreenCanvas ? await canvas.convertToBlob({ type: "image/png" }) : await new Promise<Blob | null>((r) => (canvas as HTMLCanvasElement).toBlob(r, "image/png"));
  if (!out || !out.size) throw new Error("empty");
  return out;
};

export interface ImageResult { name: string; data: Blob; notes: string[] }

/** Converts one image. Returns what to read, or throws an Error whose message says what to do. */
export async function convertImage(name: string, data: ArrayBuffer, decode: Decoder = browserDecode): Promise<ImageResult> {
  const kind = sniffImage(new Uint8Array(data, 0, Math.min(16, data.byteLength)));
  const base = name.replace(/\.[^.]+$/, "");
  if (kind === "png" || kind === "jpeg" || kind === "webp") return { name: `${base}.${kind === "jpeg" ? "jpg" : kind}`, data: new Blob([data], { type: `image/${kind}` }), notes: name.toLowerCase().endsWith(`.${kind === "jpeg" ? "jpg" : kind}`) || (kind === "jpeg" && /\.jpeg$/i.test(name)) ? [] : [`${name} is really a ${kind.toUpperCase()} picture, so it was read as one.`] };
  if (kind === "unknown") throw new Error(`"${name}" is not a picture this app can read (its contents don't match its name). Save it as PNG, JPEG or PDF.`);
  const notes: string[] = [];
  if (kind === "tiff") { const pages = tiffPages(data); if (pages > 1) notes.push(`${name} has ${pages} pages. Only the first page can be read from a TIFF here; save the scan as a PDF to read every page.`); }
  const mime = kind === "heic" ? "image/heic" : kind === "tiff" ? "image/tiff" : "image/bmp";
  try {
    return { name: `${base}.png`, data: await decode(new Blob([data], { type: mime })), notes: [...notes, `${name} was converted to PNG on this device.`] };
  } catch {
    throw new Error(`${name}: ${CONVERT_HELP[kind]}`);
  }
}
