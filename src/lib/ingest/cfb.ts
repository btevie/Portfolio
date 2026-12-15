/**
 * Reader for OLE2 / Compound File Binary files: the container behind legacy Excel (.xls) and Outlook messages (.msg).
 * Read-only, bounded, and never trusts a sector number: every chain is length-capped and every offset checked.
 */
export interface CfbEntry { name: string; path: string; type: 1 | 2 | 5; start: number; size: number }
export interface Cfb { entries: CfbEntry[]; read(e: CfbEntry): Uint8Array }

const SIG = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
export const CFB_MAX_BYTES = 40 * 1024 * 1024;
export const looksLikeCfb = (b: Uint8Array) => b.length >= 512 && SIG.every((v, i) => b[i] === v);
const END = 0xfffffffa; // every sector id at or above this is a marker, not a sector

export function readCfb(b: Uint8Array): Cfb {
  if (!looksLikeCfb(b)) throw new Error("This is not a legacy Office or Outlook file.");
  if (b.length > CFB_MAX_BYTES) throw new Error("This file is too large to open here.");
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const shift = v.getUint16(30, true), mshift = v.getUint16(32, true);
  if ((shift !== 9 && shift !== 12) || mshift !== 6) throw new Error("This file's layout is not supported.");
  const ss = 1 << shift, ms = 1 << mshift;
  const maxSectors = Math.floor(b.length / ss) + 1;
  const dirStart = v.getUint32(48, true), cutoff = v.getUint32(56, true), miniStart = v.getUint32(60, true), difatStart = v.getUint32(68, true), nDifat = v.getUint32(72, true);
  const sector = (s: number): Uint8Array => {
    const o = (s + 1) * ss;
    if (s >= END || o >= b.length) throw new Error("This file is damaged.");
    return b.subarray(o, Math.min(o + ss, b.length));
  };
  const u32s = (bytes: Uint8Array) => { const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); return Array.from({ length: bytes.length >> 2 }, (_, i) => dv.getUint32(i * 4, true)); };
  const fatSectors: number[] = [];
  for (let i = 0; i < 109; i++) { const id = v.getUint32(76 + 4 * i, true); if (id < END) fatSectors.push(id); }
  for (let d = difatStart, guard = 0; d < END && guard < Math.min(nDifat, 256); guard++) { const w = u32s(sector(d)); for (const id of w.slice(0, -1)) if (id < END) fatSectors.push(id); d = w[w.length - 1]; }
  const fat = fatSectors.flatMap((s) => u32s(sector(s)));
  const chain = (start: number, table: number[]): number[] => {
    const out: number[] = [];
    for (let s = start; s < END && out.length <= maxSectors; s = table[s] ?? END) out.push(s);
    return out;
  };
  const concat = (parts: Uint8Array[], size: number): Uint8Array => {
    const out = new Uint8Array(Math.min(size, parts.reduce((n, p) => n + p.length, 0)));
    let at = 0;
    for (const p of parts) { if (at >= out.length) break; out.set(p.subarray(0, out.length - at), at); at += p.length; }
    return out;
  };
  const bigStream = (start: number, size: number) => concat(chain(start, fat).map(sector), size);

  // Directory.
  const dir = bigStream(dirStart, Math.min(CFB_MAX_BYTES, chain(dirStart, fat).length * ss));
  const dv = new DataView(dir.buffer, dir.byteOffset, dir.byteLength);
  const count = Math.floor(dir.length / 128);
  interface Raw { name: string; type: number; left: number; right: number; child: number; start: number; size: number }
  const raw: Raw[] = [];
  for (let i = 0; i < count; i++) {
    const o = i * 128, len = Math.min(dv.getUint16(o + 64, true), 64);
    let name = "";
    for (let k = 0; k < len - 2; k += 2) name += String.fromCharCode(dv.getUint16(o + k, true));
    raw.push({ name, type: dv.getUint8(o + 66), left: dv.getUint32(o + 68, true), right: dv.getUint32(o + 72, true), child: dv.getUint32(o + 76, true), start: dv.getUint32(o + 116, true), size: dv.getUint32(o + 120, true) });
  }
  if (!raw.length || raw[0].type !== 5) throw new Error("This file is damaged.");
  const entries: CfbEntry[] = [];
  const seen = new Set<number>();
  const walk = (id: number, prefix: string, depth: number) => {
    if (id >= raw.length || seen.has(id) || depth > 40 || entries.length > 5000) return;
    seen.add(id);
    const r = raw[id];
    walk(r.left, prefix, depth + 1);
    if (r.type === 1 || r.type === 2) {
      const path = prefix ? `${prefix}/${r.name}` : r.name;
      entries.push({ name: r.name, path, type: r.type, start: r.start, size: r.size });
      if (r.type === 1) walk(r.child, path, depth + 1);
    }
    walk(r.right, prefix, depth + 1);
  };
  seen.add(0);
  walk(raw[0].child, "", 0);

  // Mini stream (small streams live inside the root entry's stream).
  let mini: Uint8Array | null = null, miniFat: number[] | null = null;
  const loadMini = () => {
    if (mini && miniFat) return;
    mini = bigStream(raw[0].start, Math.min(raw[0].size, CFB_MAX_BYTES));
    miniFat = chain(miniStart, fat).flatMap((s) => u32s(sector(s)));
  };
  return {
    entries,
    read(e) {
      if (e.type !== 2) return new Uint8Array();
      if (e.size > CFB_MAX_BYTES) throw new Error("A part of this file is too large to open.");
      if (e.size < cutoff) {
        loadMini();
        const parts = chain(e.start, miniFat!).map((s) => { const o = s * ms; if (o >= mini!.length) throw new Error("This file is damaged."); return mini!.subarray(o, o + ms); });
        return concat(parts, e.size);
      }
      return bigStream(e.start, e.size);
    },
  };
}
