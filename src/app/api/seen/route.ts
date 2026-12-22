import { NextRequest, NextResponse } from "next/server";

/**
 * Leaves one flag in the browser, set by the server: "this browser has held bills here before". It carries no data. A cookie the server sets
 * is not wiped after a week of non-use the way script-written storage is in an iPhone's Safari, so if the saved bills vanish but this flag is
 * still there, the app can say the browser cleared them (and what to do) instead of showing a silently empty app.
 */
export const dynamic = "force-dynamic";
export async function POST(req: NextRequest) {
  if (req.headers.get("x-overbill-csrf") !== "1" || req.headers.get("sec-fetch-site") === "cross-site") return new NextResponse(null, { status: 403 });
  const res = new NextResponse(null, { status: 204, headers: { "Cache-Control": "no-store" } });
  res.cookies.set("ob_seen", "1", { maxAge: 400 * 86_400, path: "/", sameSite: "lax", secure: process.env.NODE_ENV === "production", httpOnly: false });
  return res;
}
