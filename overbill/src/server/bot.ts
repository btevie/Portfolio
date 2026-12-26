import { NextRequest } from "next/server";

/** Cloudflare Turnstile, checked on the server before any password work. On when OVERBILL_TURNSTILE_SECRET is set. */
export const botCheckOn = () => !!process.env.OVERBILL_TURNSTILE_SECRET;
export async function humanVerified(req: NextRequest, token: string | undefined): Promise<boolean> {
  if (!botCheckOn()) return true;
  if (!token) return false;
  const hop = process.env.OVERBILL_TRUST_PROXY === "1" ? req.headers.get("x-forwarded-for")?.split(",").pop()?.trim() : undefined;
  try {
    const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST", cache: "no-store", signal: AbortSignal.timeout(5_000),
      body: new URLSearchParams({ secret: process.env.OVERBILL_TURNSTILE_SECRET!, response: token, ...(hop ? { remoteip: hop } : {}) }),
    });
    return r.ok && ((await r.json()) as { success?: boolean }).success === true;
  } catch { return false; }
}
