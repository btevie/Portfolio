/** Settings that would break or weaken the login server, checked at startup (src/instrumentation.ts) and again before the first key is used. */
type Env = Record<string, string | undefined>;

export function secretProblem(secret: string | undefined): string | null {
  const how = "Make one with `openssl rand -base64 48`.";
  if (!secret) return `Set OVERBILL_AUTH_SECRET. ${how} If this server already has accounts and a .data/auth.secret file, put that file's text in the variable.`;
  if (Buffer.byteLength(secret) < 32) return `OVERBILL_AUTH_SECRET must be at least 32 bytes. ${how}`;
  if (new Set(secret).size < 12 || /change[-_ ]?me|dev[-_ ]?secret|example|password/i.test(secret)) return `OVERBILL_AUTH_SECRET is too easy to guess. ${how}`;
  return null;
}

const isLocalhost = (h: string) => h === "localhost" || h === "127.0.0.1" || h === "[::1]";
/** https, or plain http only on this computer or outside production. */
function safeUrl(value: string | undefined, production: boolean): boolean {
  try { const u = new URL(value ?? ""); return u.protocol === "https:" || (u.protocol === "http:" && (!production || isLocalhost(u.hostname))); } catch { return false; }
}

export function configProblems(env: Env = process.env): string[] {
  if (env.OVERBILL_SERVER_AUTH !== "1") return [];
  const out: string[] = [];
  const production = env.NODE_ENV === "production";
  const secret = secretProblem(env.OVERBILL_AUTH_SECRET);
  if (secret) out.push(secret);
  if (env.OVERBILL_AUTH_SECRET_PREVIOUS && env.OVERBILL_AUTH_SECRET_PREVIOUS.length < 32) out.push("OVERBILL_AUTH_SECRET_PREVIOUS must be the whole old secret (32+ characters), or empty.");
  if (production && !safeUrl(env.OVERBILL_PUBLIC_URL, true)) out.push("Set OVERBILL_PUBLIC_URL, the https address people use to reach this server.");
  if (production && env.OVERBILL_BREACH_CHECK === "0") out.push("OVERBILL_BREACH_CHECK=0 turns off the leaked-password check, which production does not allow.");
  if (env.OVERBILL_MAIL_WEBHOOK && !safeUrl(env.OVERBILL_MAIL_WEBHOOK, production)) out.push("OVERBILL_MAIL_WEBHOOK must be an https address.");
  if (!!env.OVERBILL_TURNSTILE_SECRET !== !!env.NEXT_PUBLIC_TURNSTILE_SITE_KEY) out.push("Set both OVERBILL_TURNSTILE_SECRET and NEXT_PUBLIC_TURNSTILE_SITE_KEY, or neither.");
  if (env.OVERBILL_SETUP_CODE && env.OVERBILL_SETUP_CODE.length < 16) out.push("OVERBILL_SETUP_CODE must be at least 16 characters, for example from `openssl rand -base64 18`.");
  if (env.OVERBILL_INBOX_DOMAIN && (!env.OVERBILL_INBOUND_SECRET || env.OVERBILL_INBOUND_SECRET.length < 16)) out.push("OVERBILL_INBOX_DOMAIN needs OVERBILL_INBOUND_SECRET (16+ characters), which the mail service sends with every delivery.");
  if (env.GOOGLE_CLIENT_SECRET && !env.NEXT_PUBLIC_GOOGLE_CLIENT_ID) out.push("GOOGLE_CLIENT_SECRET needs NEXT_PUBLIC_GOOGLE_CLIENT_ID.");
  if (env.GOOGLE_CLIENT_SECRET && !safeUrl(env.OVERBILL_PUBLIC_URL, production)) out.push("Connecting Gmail needs OVERBILL_PUBLIC_URL, the https address Google sends people back to.");
  if (env.OVERBILL_ALLOW_SIGNUP === "1") {
    if (!env.OVERBILL_MAIL_WEBHOOK) out.push("OVERBILL_ALLOW_SIGNUP=1 needs OVERBILL_MAIL_WEBHOOK, so new addresses can be confirmed by email.");
    if (!safeUrl(env.OVERBILL_PUBLIC_URL, production)) out.push("OVERBILL_ALLOW_SIGNUP=1 needs OVERBILL_PUBLIC_URL, the https address people use to reach this server.");
    if (production && !env.OVERBILL_TURNSTILE_SECRET) out.push("OVERBILL_ALLOW_SIGNUP=1 needs a Turnstile bot check (OVERBILL_TURNSTILE_SECRET and NEXT_PUBLIC_TURNSTILE_SITE_KEY) in production.");
  }
  return out;
}

/** Next only logs an error thrown from instrumentation and carries on, answering every request with a 500. Stop instead. */
export function enforceConfig(): void {
  const problems = configProblems();
  if (!problems.length) return;
  console.error(`Overbill cannot start the login server:\n- ${problems.join("\n- ")}`);
  process.exit(1);
}
