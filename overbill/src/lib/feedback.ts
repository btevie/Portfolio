/** Beta feedback by email. The draft carries the app version and browser basics only: never an invoice, vendor, amount, name or id. */
export const FEEDBACK_EMAIL = "support@overbill.app";
const VERSION = process.env.NEXT_PUBLIC_APP_VERSION ?? "dev";

/** Top-level section only ("/invoices/inv-123" becomes "/invoices"), so no record id leaves the page. */
export function safeRoute(path: string): string {
  const first = path.split(/[?#]/)[0].split("/").filter(Boolean)[0];
  return first ? `/${first}` : "/";
}

export function feedbackBody(env?: { ua: string; lang: string; viewport: string; route: string }): string {
  const lines = [
    "What happened, or what would help? (write here)",
    "",
    "",
    "Please don't paste bills, amounts or personal details.",
    "",
    "--- Diagnostics (no bill or personal data) ---",
    `App version: ${VERSION}`,
  ];
  if (env) lines.push(`Browser: ${env.ua}`, `Language: ${env.lang}`, `Window: ${env.viewport}`, `Section: ${env.route}`);
  return lines.join("\n");
}

export function feedbackHref(): string {
  const env = typeof window === "undefined" ? undefined : {
    ua: navigator.userAgent, lang: navigator.language, viewport: `${window.innerWidth}x${window.innerHeight}`, route: safeRoute(window.location.pathname),
  };
  return `mailto:${FEEDBACK_EMAIL}?subject=${encodeURIComponent(`Overbill beta feedback (v${VERSION})`)}&body=${encodeURIComponent(feedbackBody(env))}`;
}
