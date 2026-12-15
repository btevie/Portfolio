/** A small, defensive ZIP reader for invoice bundles. Nothing is written anywhere and paths inside the archive are never used. */
export const ZIP_LIMITS = { entries: 200, files: 50, entryBytes: 10 * 1024 * 1024, totalBytes: 60 * 1024 * 1024 };
export interface ZipEntry { name: string; /** The full path inside the archive. Used only as a lookup key, never to write anything. */ path: string; data: Uint8Array }

const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
export function crc32(b: Uint8Array): number { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

/** Inflates with a hard output cap, so a small archive cannot expand without limit. */
async function inflate(data: Uint8Array, cap: number): Promise<Uint8Array | null> {
  const reader = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const chunks: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > cap) { await reader.cancel(); return null; }
    chunks.push(value);
  }
  const out = new Uint8Array(n);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

export async function readZip(buffer: ArrayBuffer, wanted: RegExp): Promise<{ files: ZipEntry[]; skipped: string[] }> {
  const b = new Uint8Array(buffer), v = new DataView(buffer);
  let end = -1;
  for (let i = b.length - 22; i >= 0 && i >= b.length - 22 - 65_535; i--) if (v.getUint32(i, true) === 0x06054b50) { end = i; break; }
  if (end < 0) throw new Error("This ZIP file is damaged or not a ZIP.");
  const count = v.getUint16(end + 10, true);
  let at = v.getUint32(end + 16, true);
  if (count === 0xffff || at === 0xffffffff) throw new Error("This ZIP is too large to open here.");
  if (count > ZIP_LIMITS.entries) throw new Error(`This ZIP holds more than ${ZIP_LIMITS.entries} files. Split it up.`);
  const files: ZipEntry[] = [], skipped: string[] = [];
  let total = 0;
  for (let n = 0; n < count; n++) {
    if (at + 46 > b.length || v.getUint32(at, true) !== 0x02014b50) throw new Error("This ZIP file is damaged.");
    const flags = v.getUint16(at + 8, true), method = v.getUint16(at + 10, true), crc = v.getUint32(at + 16, true), packed = v.getUint32(at + 20, true), size = v.getUint32(at + 24, true);
    const nameLen = v.getUint16(at + 28, true), skip = v.getUint16(at + 30, true) + v.getUint16(at + 32, true), local = v.getUint32(at + 42, true);
    const path = new TextDecoder().decode(b.subarray(at + 46, at + 46 + nameLen));
    at += 46 + nameLen + skip;
    const name = path.split(/[/\\]/).pop() ?? "";
    if (!name || path.startsWith("__MACOSX/") || name.startsWith(".")) continue;
    const refuse = (why: string) => skipped.push(`${name.slice(0, 100)}: ${why}`);
    if (!wanted.test(name)) { refuse("not an invoice file type"); continue; }
    if (flags & 1) { refuse("password-protected"); continue; }
    if (method !== 0 && method !== 8) { refuse("unsupported compression"); continue; }
    if (size > ZIP_LIMITS.entryBytes || files.length >= ZIP_LIMITS.files || total + size > ZIP_LIMITS.totalBytes) { refuse("too large, or too many files"); continue; }
    if (local + 30 > b.length || v.getUint32(local, true) !== 0x04034b50) { refuse("damaged"); continue; }
    const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    if (start + packed > b.length) { refuse("damaged"); continue; }
    const raw = b.subarray(start, start + packed);
    let data: Uint8Array | null;
    try { data = method === 0 ? raw.slice() : await inflate(raw, Math.min(size, ZIP_LIMITS.entryBytes)); } catch { data = null; }
    if (!data || data.length !== size || crc32(data) !== crc) { refuse("damaged"); continue; }
    total += size;
    files.push({ name: name.slice(-150), path: path.replace(/\\/g, "/").slice(-300), data });
  }
  return { files, skipped };
}
