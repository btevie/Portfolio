/**
 * Outgoing mail, used only when sign-up is open to others. Overbill does not send mail itself: it posts {to, subject, text}
 * as JSON to a webhook you run or rent (OVERBILL_MAIL_WEBHOOK), with OVERBILL_MAIL_TOKEN as a bearer token if set.
 */
export const mailConfigured = () => !!process.env.OVERBILL_MAIL_WEBHOOK && !!process.env.OVERBILL_PUBLIC_URL;

/** Callers do not await this: how long mail takes must not show whether an account exists. */
export async function sendMail(to: string, subject: string, text: string): Promise<void> {
  const url = process.env.OVERBILL_MAIL_WEBHOOK;
  if (!url) return;
  const token = process.env.OVERBILL_MAIL_TOKEN;
  try {
    const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify({ to, subject, text }), signal: AbortSignal.timeout(10_000) });
    if (!r.ok) console.error("mail error", r.status);
  } catch (err) { console.error("mail error", err instanceof Error ? err.name : "error"); }
}

/** The link is built from the configured address, never from the request's Host header. The token sits after #, so it is not logged. */
export const confirmLink = (token: string) => `${new URL("/log-in", process.env.OVERBILL_PUBLIC_URL).href}#confirm=${token}`;
export const resetLink = (token: string) => `${new URL("/log-in", process.env.OVERBILL_PUBLIC_URL).href}#reset=${token}`;
