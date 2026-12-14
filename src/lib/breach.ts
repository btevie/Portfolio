/** True when the password appears in a known leak. If the check cannot run (offline), it lets the person carry on. */
export async function leakedPassword(pw: string): Promise<boolean> {
  try {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-1", new TextEncoder().encode(pw)));
    const hex = [...digest].map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
    const r = await fetch(`/api/breach?prefix=${hex.slice(0, 5)}`, { cache: "no-store", signal: AbortSignal.timeout(4000) });
    if (!r.ok) return false;
    const rest = hex.slice(5);
    return (await r.text()).split("\n").some((line) => { const [suffix, count] = line.trim().split(":"); return suffix === rest && Number(count) > 0; });
  } catch { return false; }
}
