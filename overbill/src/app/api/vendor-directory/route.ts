import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { makeLimiter } from "@/lib/rate-window";
import { findVendor, parseDirectory } from "@/lib/vendor-directory";

/**
 * Looks up one vendor's dispute address. One name per request, so the list is not handed out whole. Nothing is stored or logged.
 * The list is read from OVERBILL_VENDOR_DIRECTORY, or .data/vendor-directory.json (ignored by git).
 */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const allow = makeLimiter(30, 60_000);
const reply = (status: number, body: Record<string, unknown>) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });

export async function POST(req: NextRequest) {
  if (req.headers.get("x-overbill-csrf") !== "1" || req.headers.get("sec-fetch-site") === "cross-site") return reply(403, { error: "Refused." });
  if (!allow().ok) return reply(429, { error: "Too many lookups. Try again in a minute." });
  let name: unknown;
  try { name = ((await req.json()) as { name?: unknown }).name; } catch { return reply(400, { error: "Bad request." }); }
  if (typeof name !== "string" || name.length > 200) return reply(400, { error: "Bad request." });
  let raw: unknown = [];
  try { raw = JSON.parse(await readFile(process.env.OVERBILL_VENDOR_DIRECTORY || path.join(/*turbopackIgnore: true*/ process.cwd(), ".data", "vendor-directory.json"), "utf8")); } catch { /* no list yet, or it does not parse: nothing is found */ }
  return reply(200, { entry: findVendor(parseDirectory(raw), name) });
}
