import { NextRequest, NextResponse } from "next/server";

/**
 * Looks up a leaked-password range (Have I Been Pwned, k-anonymity). The browser sends only the first 5 characters of the
 * password's SHA-1, so neither this server nor the service learns the password. It goes through here so the page itself still
 * talks to no other site.
 */
export const dynamic = "force-dynamic";
const RANGE = "https://api.pwnedpasswords.com/range/";

export async function GET(req: NextRequest) {
  const prefix = req.nextUrl.searchParams.get("prefix") ?? "";
  if (!/^[0-9A-F]{5}$/.test(prefix)) return new NextResponse(null, { status: 400 });
  try {
    const r = await fetch(RANGE + prefix, { headers: { "Add-Padding": "true" }, cache: "no-store", signal: AbortSignal.timeout(3000) });
    if (!r.ok) return new NextResponse(null, { status: 502 });
    return new NextResponse(await r.text(), { headers: { "content-type": "text/plain", "Cache-Control": "no-store" } });
  } catch { return new NextResponse(null, { status: 502 }); }
}
