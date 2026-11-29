/** File transfer over a data channel: one JSON header, binary chunks, one JSON end marker. Receiver verifies the byte count. */
export const CHUNK = 16 * 1024;
export const MAX_RECEIVE_BYTES = 12 * 1024 * 1024;
const ALLOWED = /^image\/(png|jpe?g|webp)$/;
/** Files accepted from one phone connection; a runaway or hostile sender cannot flood the inbox. */
export const MAX_FILES_PER_SESSION = 20;

/** The real type of a file from its first bytes, or null. The declared type is never trusted. */
export function sniffImageType(b: Uint8Array): "image/png" | "image/jpeg" | "image/webp" | "application/pdf" | null {
  const at = (o: number, sig: number[]) => sig.every((v, i) => b[o + i] === v);
  if (at(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (at(0, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (at(0, [0x52, 0x49, 0x46, 0x46]) && at(8, [0x57, 0x45, 0x42, 0x50])) return "image/webp";
  if (at(0, [0x25, 0x50, 0x44, 0x46, 0x2d])) return "application/pdf";
  return null;
}

export interface ChannelLike { readyState: string; bufferedAmount: number; bufferedAmountLowThreshold: number; send(d: string | ArrayBuffer): void; addEventListener(t: string, cb: () => void): void }

export async function sendFile(ch: ChannelLike, file: Blob, name: string): Promise<void> {
  if (ch.readyState !== "open") throw new Error("The connection is not open.");
  ch.bufferedAmountLowThreshold = CHUNK * 8;
  ch.send(JSON.stringify({ k: "file", name, type: file.type, size: file.size }));
  for (let o = 0; o < file.size; o += CHUNK) {
    if (ch.readyState !== "open") throw new Error("The connection closed while sending.");
    if (ch.bufferedAmount > CHUNK * 32) await new Promise<void>((r) => { ch.addEventListener("bufferedamountlow", () => r()); ch.addEventListener("close", () => r()); });
    ch.send(await file.slice(o, o + CHUNK).arrayBuffer());
  }
  ch.send(JSON.stringify({ k: "end" }));
}

/** Returns a message handler; calls `onFile` once a whole, size-checked image has arrived. Anything unexpected is dropped. */
export function receiver(onFile: (f: File) => void, onError: (m: string) => void) {
  let head: { name: string; type: string; size: number } | null = null;
  let parts: ArrayBuffer[] = [];
  let got = 0;
  let accepted = 0;
  return (data: unknown) => {
    if (typeof data === "string") {
      let m: { k?: string; name?: unknown; type?: unknown; size?: unknown };
      try { m = JSON.parse(data); } catch { return; }
      if (m.k === "file" && typeof m.name === "string" && typeof m.type === "string" && typeof m.size === "number") {
        if (accepted >= MAX_FILES_PER_SESSION) { head = null; return onError(`Too many photos in one session (limit ${MAX_FILES_PER_SESSION}). Reconnect to send more.`); }
        if (!ALLOWED.test(m.type) || m.size <= 0 || m.size > MAX_RECEIVE_BYTES) { head = null; return onError("The phone sent a file Overbill does not accept (images up to 12 MB only)."); }
        head = { name: m.name.replace(/[^\w.\- ]+/g, "_").slice(0, 80) || "phone-photo.jpg", type: m.type, size: m.size }; parts = []; got = 0;
      } else if (m.k === "end" && head) {
        if (got !== head.size) onError("The photo arrived incomplete. Please send it again.");
        else {
          const first = parts[0] ? new Uint8Array(parts[0].slice(0, 16)) : new Uint8Array(0);
          const real = sniffImageType(first);
          // PDFs are not accepted over this channel: only images whose bytes match what the sender declared.
          if (real !== head.type) onError("The file's contents did not match an image type Overbill accepts, so it was dropped.");
          else { accepted++; onFile(new File(parts, head.name, { type: real })); }
        }
        head = null; parts = []; got = 0;
      }
      return;
    }
    if (!head || !(data instanceof ArrayBuffer)) return;
    got += data.byteLength;
    if (got > head.size) { head = null; parts = []; return onError("The photo was larger than announced and was dropped."); }
    parts.push(data);
  };
}
