/**
 * Serverless pairing for "scan with phone". The two browsers swap one WebRTC offer and one answer by QR code or pasted text,
 * so no Overbill server (or any cloud) ever relays a photo. Offers carry local-network addresses only (no STUN/TURN).
 */
const b64 = (u: Uint8Array) => { let s = ""; for (const b of u) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
const unb64 = (t: string) => Uint8Array.from(atob(t.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

async function pipe(data: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Response(new Blob([data as BlobPart]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}

export async function packDescription(d: { type: string; sdp: string }): Promise<string> {
  const json = JSON.stringify({ t: d.type === "offer" ? "o" : "a", s: d.sdp });
  return b64(await pipe(new TextEncoder().encode(json), new CompressionStream("gzip")));
}

export async function unpackDescription(code: string): Promise<RTCSessionDescriptionInit> {
  const clean = code.trim().replace(/^(?:.*[#&])?[oa]=/, "").replace(/\s+/g, "");
  if (clean.length > 12_000) throw new Error("That code is too long to be a pairing code.");
  const raw = JSON.parse(new TextDecoder().decode(await pipe(unb64(clean), new DecompressionStream("gzip")))) as { t: string; s: string };
  if ((raw.t !== "o" && raw.t !== "a") || typeof raw.s !== "string" || !raw.s.startsWith("v=0") || raw.s.length > 20_000) throw new Error("That code is not a valid pairing code.");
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
