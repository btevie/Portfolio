/** File transfer over a data channel: one JSON header, binary chunks, one JSON end marker. Receiver verifies the byte count. */
export const CHUNK = 16 * 1024;
export const MAX_RECEIVE_BYTES = 12 * 1024 * 1024;
const ALLOWED = /^image\/(png|jpe?g|webp)$/;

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
  return (data: unknown) => {
    if (typeof data === "string") {
      let m: { k?: string; name?: unknown; type?: unknown; size?: unknown };
      try { m = JSON.parse(data); } catch { return; }
      if (m.k === "file" && typeof m.name === "string" && typeof m.type === "string" && typeof m.size === "number") {
        if (!ALLOWED.test(m.type) || m.size <= 0 || m.size > MAX_RECEIVE_BYTES) { head = null; return onError("The phone sent a file Overbill does not accept (images up to 12 MB only)."); }
        head = { name: m.name.replace(/[^\w.\- ]+/g, "_").slice(0, 80) || "phone-photo.jpg", type: m.type, size: m.size }; parts = []; got = 0;
      } else if (m.k === "end" && head) {
        if (got !== head.size) onError("The photo arrived incomplete. Please send it again.");
        else onFile(new File(parts, head.name, { type: head.type }));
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
