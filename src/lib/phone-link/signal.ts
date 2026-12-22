/**
 * Serverless pairing for "scan with phone". The two browsers swap one WebRTC offer and one answer by QR code or pasted text,
 * so no Overbill server (or any cloud) ever relays a photo. Offers carry local-network addresses only (no STUN/TURN).
 */
const b64 = (u: Uint8Array) => { let s = ""; for (const b of u) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
const unb64 = (t: string) => Uint8Array.from(atob(t.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

/** Hard cap on what a pairing code may expand to. A real description is a few KB; a hostile gzip stream could otherwise inflate about 1000 times. */
const MAX_UNPACKED_BYTES = 64 * 1024;

async function pipe(data: Uint8Array, stream: CompressionStream | DecompressionStream, max = Infinity): Promise<Uint8Array> {
  const reader = new Blob([data as BlobPart]).stream().pipeThrough(stream).getReader();
  const chunks: Uint8Array[] = []; let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) { await reader.cancel(); throw new Error("That code is not a valid pairing code."); }
    chunks.push(value);
  }
  const out = new Uint8Array(size); let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.byteLength; }
  return out;
}

/** Raised whenever the two pages change what they say to each other. A tab left open from before an update is told to reload instead of half-working. */
export const PROTOCOL = 2;

/** `stale` says which page is behind: this one, or the one that made the code. */
export class VersionMismatch extends Error {
  constructor(readonly stale: "here" | "there") {
    super(stale === "here" ? "This page is out of date. Reload it, then pair again with a new code." : "The other device has an older Overbill page open. Reload it there, then pair again with a new code.");
  }
}

export async function packDescription(d: { type: string; sdp: string }): Promise<string> {
  const json = JSON.stringify({ t: d.type === "offer" ? "o" : "a", s: d.sdp, v: PROTOCOL });
  return b64(await pipe(new TextEncoder().encode(json), new CompressionStream("gzip")));
}

export async function unpackDescription(code: string): Promise<RTCSessionDescriptionInit> {
  const clean = code.trim().replace(/^(?:.*[#&])?[oa]=/, "").replace(/\s+/g, "");
  if (clean.length > 12_000) throw new Error("That code is too long to be a pairing code.");
  const raw = JSON.parse(new TextDecoder().decode(await pipe(unb64(clean), new DecompressionStream("gzip"), MAX_UNPACKED_BYTES))) as { t: string; s: string; v?: unknown };
  if ((raw.t !== "o" && raw.t !== "a") || typeof raw.s !== "string" || !raw.s.startsWith("v=0") || raw.s.length > 20_000) throw new Error("That code is not a valid pairing code.");
  const v = typeof raw.v === "number" ? raw.v : 1; // codes from before versions were written
  if (v !== PROTOCOL) throw new VersionMismatch(v > PROTOCOL ? "here" : "there");
  return { type: raw.t === "o" ? "offer" : "answer", sdp: raw.s };
}

/** Wait until the browser has listed its local addresses; the QR must contain all of them (no trickle). */
export function gathered(pc: RTCPeerConnection, timeoutMs = 4000): Promise<void> {
  if (pc.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((res) => {
    const done = () => { pc.removeEventListener("icegatheringstatechange", on); clearTimeout(t); res(); };
    const on = () => { if (pc.iceGatheringState === "complete") done(); };
    const t = setTimeout(done, timeoutMs);
    pc.addEventListener("icegatheringstatechange", on);
  });
}

export const newPeer = () => new RTCPeerConnection({ iceServers: [] });
