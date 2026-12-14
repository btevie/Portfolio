import { createHash } from "node:crypto";

/**
 * Has this password appeared in a known leak? Asks Have I Been Pwned using k-anonymity: only the first 5 characters of the
 * password's SHA-1 leave this server, and the matching is done here. If the service cannot be reached the password is allowed,
 * so an outage never stops sign-up. Set OVERBILL_BREACH_CHECK=0 to make no outside call at all.
 */
export async function isBreached(pw: string): Promise<boolean> {
  if (process.env.OVERBILL_BREACH_CHECK === "0") return false;
  const digest = createHash("sha1").update(pw.normalize("NFKC")).digest("hex").toUpperCase();
  try {
    const r = await fetch(`https://api.pwnedpasswords.com/range/${digest.slice(0, 5)}`, { headers: { "Add-Padding": "true" }, cache: "no-store", signal: AbortSignal.timeout(2_500) });
    if (!r.ok) return false;
    const suffix = digest.slice(5);
    // Padding rows carry a count of 0 and do not mean the password was seen.
    return (await r.text()).split("\n").some((line) => { const [s, n] = line.trim().split(":"); return s === suffix && Number(n) > 0; });
  } catch { return false; }
}
export const BREACHED = "That password has appeared in a known data leak. Choose a different one.";
