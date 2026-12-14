import { isIPv6 } from "node:net";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

/** Every auth response: JSON, never cached, never sniffed, never framed. No CORS header is ever sent, so no other site can read one. */
export function json(body: unknown, status = 200, headers: Record<string, string> = {}): NextResponse {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer", "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; form-action 'none'", ...headers } });
}
export const fail = (status: number, error: string, extra: Record<string, unknown> = {}) => json({ ok: false, error, ...extra }, status);

const groupsOf = (bare: string): string[] => {
  const [head, tail] = bare.toLowerCase().split("::");
  const groups = (part?: string) => (part ? part.split(":") : []);
  const left = groups(head), right = groups(tail);
  // A dotted IPv4 ending stands for two groups.
  const width = right.length + (right.at(-1)?.includes(".") ? 1 : 0);
  const all = tail === undefined ? left : [...left, ...Array<string>(Math.max(0, 8 - left.length - width)).fill("0"), ...right];
  return all.map((g) => (g.includes(".") ? g : parseInt(g, 16).toString(16)));
};
const v4Of = (bare: string) => /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(bare)?.[1];

/** One IPv6 subscriber usually holds a whole /64, so it is counted as one address. IPv4 written as IPv6 counts as IPv4. */
export function network(ip: string): string {
  const bare = ip.split("%")[0];
  if (!isIPv6(bare)) return ip;
  return v4Of(bare) ?? `${groupsOf(bare).slice(0, 4).join(":")}::/64`;
}

/** The last forwarding hop, which is the one our own proxy appended. Believed only when the owner says such a proxy exists. */
function rawIp(req: NextRequest): string | null {
  if (process.env.OVERBILL_TRUST_PROXY !== "1") return null;
  return req.headers.get("x-forwarded-for")?.split(",").pop()?.trim().slice(0, 64) || null;
}
/** Where the request came from, as counted by the rate limits. */
export const clientIp = (req: NextRequest): string => { const ip = rawIp(req); return ip ? network(ip) : "direct"; };
/** The wider network a session lives on: /24 for IPv4, /48 for IPv6. */
export function ipPrefix(req: NextRequest): string {
  const ip = rawIp(req);
  if (!ip) return "direct";
  const bare = ip.split("%")[0];
  const v4 = isIPv6(bare) ? v4Of(bare) : bare;
  if (v4) return /^\d+\.\d+\.\d+\.\d+$/.test(v4) ? `${v4.split(".").slice(0, 3).join(".")}.0/24` : "unknown";
  return `${groupsOf(bare).slice(0, 3).join(":")}::/48`;
}

/** The one origin this app is served from. In production it is the configured address; in development, the address asked for. */
export function appOrigin(req: NextRequest): string | null {
  const configured = process.env.OVERBILL_PUBLIC_URL;
  const host = req.headers.get("host");
  try {
    if (configured) return new URL(configured).origin;
    if (process.env.NODE_ENV === "production" || !host) return null;
    return new URL(`${req.nextUrl.protocol}//${host}`).origin;
  } catch { return null; }
}

const MAX_BODY = 16_384;
export type Parsed<T> = { kind: "OK"; data: T } | { kind: "REFUSED"; response: NextResponse };
const refused = (status: number, error: string): { kind: "REFUSED"; response: NextResponse } => ({ kind: "REFUSED", response: fail(status, error) });

/**
 * Checks every state-changing request before any work is done:
 *  - the Origin header is exactly the app's origin (scheme, host and port), and Sec-Fetch-Site does not say cross-site;
 *  - a custom header that a plain HTML form cannot send;
 *  - JSON only, a small body, and exactly the fields the route asked for.
 */
export async function guardedBody<S extends z.ZodType>(req: NextRequest, schema: S): Promise<Parsed<z.output<S>>> {
  const expected = appOrigin(req);
  if (!expected || req.headers.get("origin") !== expected) return refused(403, "Request refused.");
  const site = req.headers.get("sec-fetch-site");
  if ((site && site !== "same-origin") || req.headers.get("sec-fetch-mode") === "navigate") return refused(403, "Request refused.");
  if (req.headers.get("x-overbill-csrf") !== "1") return refused(403, "Request refused.");
  if ((req.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase() !== "application/json") return refused(415, "Unsupported content type.");
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY) return refused(413, "Request too large.");
  const reader = req.body?.getReader();
  const chunks: Uint8Array[] = []; let size = 0;
  if (reader) for (;;) { const { done, value } = await reader.read(); if (done) break; size += value.byteLength; if (size > MAX_BODY) { await reader.cancel(); return refused(413, "Request too large."); } chunks.push(value); }
  let value: unknown;
  // A __proto__ key would be applied as a prototype by some copies and slip past the unknown-field check, so it is refused outright.
  let poisoned = false;
  try { value = JSON.parse(Buffer.concat(chunks).toString("utf8"), (k, v: unknown) => { if (k === "__proto__" || k === "constructor" || k === "prototype") poisoned = true; return v; }); }
  catch { return refused(400, "Invalid request."); }
  if (poisoned) return refused(400, "Invalid request.");
  const result = schema.safeParse(value);
  return result.success ? { kind: "OK", data: result.data } : refused(400, "Invalid request.");
}
