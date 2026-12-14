import { isIPv6 } from "node:net";
import { NextRequest, NextResponse } from "next/server";
import { keyed } from "./secrets";

/** Every auth response: JSON, never cached, never sniffed. */
export function json(body: unknown, status = 200, headers: Record<string, string> = {}): NextResponse {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...headers } });
}
export const fail = (status: number, error: string, extra: Record<string, unknown> = {}) => json({ ok: false, error, ...extra }, status);

/** One IPv6 subscriber usually holds a whole /64, so it is counted as one address. IPv4 written as IPv6 counts as IPv4. */
export function network(ip: string): string {
  const bare = ip.split("%")[0];
  if (!isIPv6(bare)) return ip;
  const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(bare)?.[1];
  if (v4) return v4;
  const [head, tail] = bare.toLowerCase().split("::");
  const groups = (part?: string) => (part ? part.split(":") : []);
  const left = groups(head), right = groups(tail);
  // A dotted IPv4 ending stands for two groups; it is never inside the first four.
  const width = right.length + (right.at(-1)?.includes(".") ? 1 : 0);
  const all = tail === undefined ? left : [...left, ...Array<string>(Math.max(0, 8 - left.length - width)).fill("0"), ...right];
  return `${all.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(":")}::/64`;
}

/** Where the request came from. Forwarding headers are believed only when the owner says a trusted proxy sets them. */
export function clientIp(req: NextRequest): string {
  if (process.env.OVERBILL_TRUST_PROXY === "1") {
    const hop = req.headers.get("x-forwarded-for")?.split(",").pop()?.trim(); // the last hop is the one our own proxy appended
    if (hop) return network(hop.slice(0, 64));
  }
  return "direct";
}
export const ipHash = (req: NextRequest) => keyed("ip", clientIp(req));

const MAX_BODY = 8_192;

/**
 * Checks every state-changing request before any work is done:
 *  - same-origin only (Origin must match Host; Sec-Fetch-Site must not say cross-site), which stops cross-site request forgery;
 *  - a custom header that a plain HTML form cannot send;
 *  - JSON only, and a small body.
 * Returns the parsed body, or a ready-made error response.
 */
export async function guardedBody(req: NextRequest): Promise<Record<string, unknown> | NextResponse> {
  const host = req.headers.get("host");
  const origin = req.headers.get("origin");
  if (!host || !origin) return fail(403, "Request refused.");
  try { if (new URL(origin).host !== host) return fail(403, "Request refused."); } catch { return fail(403, "Request refused."); }
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return fail(403, "Request refused.");
  if (req.headers.get("x-overbill-csrf") !== "1") return fail(403, "Request refused.");
  if (!(req.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) return fail(415, "Unsupported content type.");
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY) return fail(413, "Request too large.");
  const reader = req.body?.getReader();
  const chunks: Uint8Array[] = []; let size = 0;
  if (reader) for (;;) { const { done, value } = await reader.read(); if (done) break; size += value.byteLength; if (size > MAX_BODY) { await reader.cancel(); return fail(413, "Request too large."); } chunks.push(value); }
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString("utf8"), (k, val) => (k === "__proto__" || k === "constructor" || k === "prototype" ? undefined : val));
    if (v === null || typeof v !== "object" || Array.isArray(v)) return fail(400, "Invalid request.");
    return v as Record<string, unknown>;
  } catch { return fail(400, "Invalid request."); }
}
export const isResponse = (x: unknown): x is NextResponse => x instanceof NextResponse;
export const str = (x: unknown, max: number): string | null => (typeof x === "string" && x.length <= max ? x : null);
