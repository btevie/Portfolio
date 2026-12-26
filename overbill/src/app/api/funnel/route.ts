import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { funnelOn, funnelSummary, isStep, recordStep } from "@/server/funnel";
import { hit } from "@/server/limits";

/**
 * Anonymous funnel counter. POST {step} adds one to today's count for that step; it stores no identifier of any kind and returns nothing.
 * GET (with the operator's key) reads the counts. Both do nothing unless OVERBILL_FUNNEL=1.
 */
export const dynamic = "force-dynamic";
const NO_STORE = { "Cache-Control": "no-store" };

export async function POST(req: NextRequest) {
  if (req.headers.get("x-overbill-csrf") !== "1" || req.headers.get("sec-fetch-site") === "cross-site") return new NextResponse(null, { status: 403 });
  if (!funnelOn()) return new NextResponse(null, { status: 204, headers: NO_STORE });
  let step: unknown;
  try { step = ((await req.json()) as { step?: unknown }).step; } catch { return new NextResponse(null, { status: 400 }); }
  if (!isStep(step)) return new NextResponse(null, { status: 400 });
  if (!hit("funnel", 1200, 60_000)) return new NextResponse(null, { status: 429, headers: NO_STORE }); // one shared cap, so nothing is keyed to a visitor
  recordStep(step);
  return new NextResponse(null, { status: 204, headers: NO_STORE });
}

export async function GET(req: NextRequest) {
  const key = process.env.OVERBILL_FUNNEL_KEY ?? "";
  const given = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  const a = Buffer.from(given), b = Buffer.from(key);
  // Byte lengths, not character counts: timingSafeEqual throws when they differ.
  const ok = funnelOn() && key.length >= 16 && a.length === b.length && timingSafeEqual(a, b);
  if (!ok) return new NextResponse(null, { status: 404 });
  return NextResponse.json({ days: funnelSummary(30) }, { headers: NO_STORE });
}
