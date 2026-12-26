import { NextRequest, NextResponse } from "next/server";
import { clientIp } from "@/server/http";
import { handleInbound } from "@/server/inbound-mail";
import { inboundSecretOk, inboxEnabled } from "@/server/inbox";
import { hit } from "@/server/limits";

/**
 * Where the mail service delivers incoming email (its "inbound webhook"). The secret travels in the `key` query parameter or an
 * `x-inbound-key` header and is compared in constant time. The reply never says whether the address existed.
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const MAX_BODY = 40 * 1024 * 1024;
const reply = (status: number) => new NextResponse(null, { status, headers: { "Cache-Control": "no-store" } });

/** Reads the body but gives up as soon as it passes the cap, so a caller cannot make the server hold a huge upload. */
async function readCapped(req: NextRequest): Promise<string | null> {
  if (!req.body) return "";
  const reader = req.body.getReader(), chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BODY) { await reader.cancel().catch(() => undefined); return null; }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function POST(req: NextRequest): Promise<Response> {
  if (!inboxEnabled()) return reply(404);
  // Check the secret first. Wrong guesses are limited per IP; a caller without the secret cannot use up the budget of real deliveries.
  const ip = clientIp(req);
  const key = req.headers.get("x-inbound-key") ?? req.nextUrl.searchParams.get("key");
  if (!inboundSecretOk(key)) return hit(`inbound:bad:${ip}`, 60, 3_600_000) ? reply(401) : reply(429);
  if (!hit(`inbound:ok:${ip}`, 600, 3_600_000)) return reply(429);
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY) return reply(413);
  let body: unknown;
  try {
    const text = await readCapped(req);
    if (text === null) return reply(413);
    body = JSON.parse(text);
  } catch { return reply(400); }
  // handleInbound is synchronous, so a thrown error is caught here. Bad or unknown mail is answered 200 inside it (no retry helps);
  // 500 is only for a failure on our side (for example the database), where the mail service should try again.
  try { handleInbound(body); } catch (err) { console.error("inbound mail error", err instanceof Error ? err.name : "error"); return reply(500); }
  return reply(200);
}
