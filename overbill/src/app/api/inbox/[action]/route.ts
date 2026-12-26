import { NextRequest } from "next/server";
import { z } from "zod";
import { requireFull, requireRecentAuth } from "@/server/auth";
import { fail, guardedBody, json } from "@/server/http";
import { hit } from "@/server/limits";
import { addressOf, inboxEnabled, KEEP_DAYS, listItems, readItem, removeItem } from "@/server/inbox";
import { gmailStatus } from "@/server/gmail";

/** The signed-in person's mail inbox: their address, what is waiting, and pulling a bill onto their device. */
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const empty = z.strictObject({});
const one = z.strictObject({ id: z.string().uuid() });

const status = (userId: string) => ({ ok: true, enabled: inboxEnabled(), address: inboxEnabled() ? addressOf(userId) : null, keepDays: KEEP_DAYS, items: listItems(userId), gmail: gmailStatus(userId) });

const handlers: Record<string, (req: NextRequest) => Promise<Response>> = {
  async status(req) {
    const b = await guardedBody(req, empty); if (b.kind === "REFUSED") return b.response;
    const s = requireFull(req); if (!s) return fail(401, "Sign in first.");
    return json(status(s.user.id));
  },
  async rotate(req) {
    const b = await guardedBody(req, empty); if (b.kind === "REFUSED") return b.response;
    const a = requireRecentAuth(req);
    if (a.kind === "UNAUTHENTICATED") return fail(401, "Sign in first.");
    if (a.kind !== "OK") return fail(403, "Confirm your password to continue.", { code: "STEP_UP_REQUIRED" });
    if (!inboxEnabled()) return fail(404, "Not found.");
    addressOf(a.session.user.id, true);
    return json(status(a.session.user.id));
  },
  async content(req) {
    const b = await guardedBody(req, one); if (b.kind === "REFUSED") return b.response;
    const s = requireFull(req); if (!s) return fail(401, "Sign in first.");
    if (!hit(`inbox-read:${s.user.id}`, 200, 3_600_000)) return fail(429, "Too many requests. Try again in a few minutes.");
    const item = readItem(s.user.id, b.data.id);
    return item ? json({ ok: true, ...item }) : fail(404, "That bill is no longer waiting.");
  },
  async remove(req) {
    const b = await guardedBody(req, one); if (b.kind === "REFUSED") return b.response;
    const s = requireFull(req); if (!s) return fail(401, "Sign in first.");
    return removeItem(s.user.id, b.data.id) ? json(status(s.user.id)) : fail(404, "That bill is no longer waiting.");
  },
};

export async function POST(req: NextRequest, ctx: { params: Promise<{ action: string }> }) {
  if (process.env.OVERBILL_SERVER_AUTH !== "1") return fail(404, "Not found.");
  const { action } = await ctx.params;
  const h = Object.hasOwn(handlers, action) ? handlers[action] : null;
  if (!h) return fail(404, "Not found.");
  try { return await h(req); } catch (err) { console.error("inbox error", err instanceof Error ? err.name : "error"); return fail(500, "Something went wrong."); }
}
