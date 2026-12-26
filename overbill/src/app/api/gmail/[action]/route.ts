import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireFull, requireRecentAuth } from "@/server/auth";
import { appOrigin, clientIp, fail, guardedBody, json } from "@/server/http";
import { beginConnect, disconnect, finishConnect, gmailConfigured, gmailStatus, scan } from "@/server/gmail";
import { hit } from "@/server/limits";

/** Connect, scan and disconnect Gmail. The callback is the one GET: Google sends the browser back to it. */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PROD = process.env.NODE_ENV === "production";
const BROWSER_COOKIE = PROD ? "__Host-ob_gmail" : "ob_gmail";
const empty = z.strictObject({});

const handlers: Record<string, (req: NextRequest) => Promise<Response>> = {
  async start(req) {
    const b = await guardedBody(req, empty); if (b.kind === "REFUSED") return b.response;
    if (!gmailConfigured()) return fail(404, "Gmail is not set up on this server.");
    const a = requireRecentAuth(req);
    if (a.kind === "UNAUTHENTICATED") return fail(401, "Sign in first.");
    if (a.kind !== "OK") return fail(403, "Confirm your password to continue.", { code: "STEP_UP_REQUIRED" });
    const { url, browser } = beginConnect(a.session.user.id);
    const res: NextResponse = json({ ok: true, url });
    // Lax, because Google sends the browser back with a top-level navigation, which a Strict cookie would not accompany.
    res.cookies.set(BROWSER_COOKIE, browser, { httpOnly: true, secure: PROD, sameSite: "lax", path: "/", maxAge: 600 });
    return res;
  },
  async scan(req) {
    const b = await guardedBody(req, empty); if (b.kind === "REFUSED") return b.response;
    const s = requireFull(req); if (!s) return fail(401, "Sign in first.");
    if (!hit(`gmail-scan:${s.user.id}`, 6, 3_600_000)) return fail(429, "Scanned a few times already. Try again in a while.");
    const r = await scan(s.user.id);
    if (!r.ok) return fail(r.reason === "not_connected" ? 409 : 502, r.reason === "expired" ? "Google no longer allows this. Connect Gmail again." : r.reason === "not_connected" ? "Gmail is not connected." : "Could not reach Gmail. Try again shortly.", { reason: r.reason });
    return json({ ...r, gmail: gmailStatus(s.user.id) });
  },
  async disconnect(req) {
    const b = await guardedBody(req, empty); if (b.kind === "REFUSED") return b.response;
    const s = requireFull(req); if (!s) return fail(401, "Sign in first.");
    await disconnect(s.user.id);
    return json({ ok: true, gmail: gmailStatus(s.user.id) });
  },
};

export async function POST(req: NextRequest, ctx: { params: Promise<{ action: string }> }) {
  if (process.env.OVERBILL_SERVER_AUTH !== "1") return fail(404, "Not found.");
  const { action } = await ctx.params;
  const h = Object.hasOwn(handlers, action) ? handlers[action] : null;
  if (!h) return fail(404, "Not found.");
  try { return await h(req); } catch (err) { console.error("gmail error", err instanceof Error ? err.name : "error"); return fail(500, "Something went wrong."); }
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ action: string }> }) {
  if (process.env.OVERBILL_SERVER_AUTH !== "1") return fail(404, "Not found.");
  const { action } = await ctx.params;
  if (action !== "callback" || !gmailConfigured()) return fail(404, "Not found.");
  const origin = appOrigin(req);
  if (!origin) return fail(404, "Not found.");
  const back = (result: string) => { const r = NextResponse.redirect(new URL(`/settings?gmail=${result}`, origin)); r.headers.set("Cache-Control", "no-store"); r.cookies.set(BROWSER_COOKIE, "", { path: "/", maxAge: 0 }); return r; };
  if (!hit(`gmail-callback:ip:${clientIp(req)}`, 30, 600_000)) return back("busy");
  const q = req.nextUrl.searchParams;
  if (q.get("error")) return back("declined");
  const state = q.get("state") ?? "", code = q.get("code") ?? "";
  if (!state || !code || state.length > 200 || code.length > 2000) return back("failed");
  try {
    const r = await finishConnect(state, code, req.cookies.get(BROWSER_COOKIE)?.value ?? "");
    return back(r.ok ? "connected" : r.reason === "scope" ? "scope" : "failed");
  } catch (err) { console.error("gmail error", err instanceof Error ? err.name : "error"); return back("failed"); }
}
