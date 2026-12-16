import { createHash } from "node:crypto";

/**
 * Has this password appeared in a known leak? Asks Have I Been Pwned using k-anonymity: only the first 5 characters of the
 * password's SHA-1 leave this server, and the matching is done here. "unknown" means the service could not be asked: a new
 * password is then refused, and a sign-in is let through, so an outage cannot lock every account out.
 * OVERBILL_BREACH_CHECK=0 makes no outside call at all (not allowed in production).
 */
export type BreachResult = "breached" | "clean" | "unknown";
export async function breachCheck(pw: string): Promise<BreachResult> {
  if (process.env.OVERBILL_BREACH_CHECK === "0" && process.env.NODE_ENV !== "production") return "clean";
  const digest = createHash("sha1").update(pw.normalize("NFKC")).digest("hex").toUpperCase();
  try {
    const r = await fetch(`https://api.pwnedpasswords.com/range/${digest.slice(0, 5)}`, { headers: { "Add-Padding": "true" }, cache: "no-store", signal: AbortSignal.timeout(5_000) });
    if (!r.ok) return "unknown";
    const suffix = digest.slice(5);
    // Padding rows carry a count of 0 and do not mean the password was seen.
    return (await r.text()).split("\n").some((line) => { const [s, n] = line.trim().split(":"); return s === suffix && Number(n) > 0; }) ? "breached" : "clean";
  } catch { return "unknown"; }
}
export const BREACHED = "That password has appeared in a known data leak. Choose a different one.";
export const BREACH_UNKNOWN = "The leaked-password check is unavailable just now. Try again in a minute.";
