import { NextRequest, NextResponse } from "next/server";
import { makeLimiter } from "@/lib/rate-window";

/**
 * Looks up a leaked-password range (Have I Been Pwned, k-anonymity). The browser sends only the first 5 characters of the
 * password's SHA-1, so neither this server nor the service learns the password. It goes through here so the page itself still
 * talks to no other site.
 */
export const dynamic = "force-dynamic";
const RANGE = "https://api.pwnedpasswords.com/range/";

/** Far more than a person typing passwords needs, and stops this server being used to hammer the outside service. */
const allow = makeLimiter(60, 60_000);

export async function GET(req: NextRequest) {
  const prefix = req.nextUrl.searchParams.get("prefix") ?? "";
  if (!/^[0-9A-F]{5}$/.test(prefix)) return new NextResponse(null, { status: 400 });
  if (req.headers.get("sec-fetch-site") === "cross-site") return new NextResponse(null, { status: 403, headers: { "Cache-Control": "no-store" } });
  if (!allow().ok) return new NextResponse(null, { status: 429, headers: { "Cache-Control": "no-store" } });
  try {
    const r = await fetch(RANGE + prefix, { headers: { "Add-Padding": "true" }, cache: "no-store", signal: AbortSignal.timeout(3000) });
    if (!r.ok) return new NextResponse(null, { status: 502 });
    return new NextResponse(await r.text(), { headers: { "content-type": "text/plain", "Cache-Control": "no-store" } });
  } catch { return new NextResponse(null, { status: 502 }); }
}
