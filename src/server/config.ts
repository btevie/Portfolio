/** Settings that would break or weaken the login server, checked once at startup (src/instrumentation.ts). */
export function configProblems(env: Record<string, string | undefined> = process.env): string[] {
  if (env.OVERBILL_SERVER_AUTH !== "1") return [];
  const out: string[] = [];
  const secret = env.OVERBILL_AUTH_SECRET;
  if (secret && secret.length < 32) out.push("OVERBILL_AUTH_SECRET must be at least 32 characters.");
  if (!secret && env.NODE_ENV === "production" && env.OVERBILL_ALLOW_SECRET_FILE !== "1") out.push("Set OVERBILL_AUTH_SECRET (32+ characters) before running in production.");
  if (env.OVERBILL_ALLOW_SIGNUP === "1") {
    if (!env.OVERBILL_MAIL_WEBHOOK) out.push("OVERBILL_ALLOW_SIGNUP=1 needs OVERBILL_MAIL_WEBHOOK, so new addresses can be confirmed by email.");
    let ok = false;
    try { const u = new URL(env.OVERBILL_PUBLIC_URL ?? ""); ok = u.protocol === "https:" || (u.protocol === "http:" && (env.NODE_ENV !== "production" || u.hostname === "localhost")); } catch { /* not a URL */ }
    if (!ok) out.push("OVERBILL_ALLOW_SIGNUP=1 needs OVERBILL_PUBLIC_URL, the https address people use to reach this server.");
  }
  return out;
}
