/** Account-portal and cancellation addresses found in an email. Offered to the person, never opened or saved by itself: senders can be faked. */
export interface MailLink { kind: "cancel" | "portal"; url: string }
const CANCEL = /cancel|opzeg|beeindig|beëindig|terminate/i;
const PORTAL = /\b(portal|account|billing|mijn|my[ -]?account|log ?in|sign ?in|manage)\b|\/(account|billing|portal|mijn|login)/i;
const ANCHOR = /<a\b[^<>]{0,600}?(?<![\w:.-])href\s*=\s*["'](https:\/\/[^"'<>\s]{1,500})["'][^<>]{0,600}>((?:[^<]|<(?!\/a\b)){0,400})/gi;
const BARE = /https:\/\/[^\s<>"')\]]{1,500}(?![^\s<>"')\]])/g; // a whole address: one over the length limit is dropped, never cut short

export function extractLinks(source: string, html: boolean): MailLink[] {
  const src = source.slice(0, 400_000);
  const found: [string, string][] = [];
  if (html) for (const m of src.matchAll(ANCHOR)) found.push([m[1].replace(/&amp;/g, "&"), m[2].replace(/<[^>]*>/g, " ").slice(0, 200)]);
  else for (const m of src.matchAll(BARE)) found.push([m[0].replace(/[.,;:]+$/, ""), src.slice(Math.max(0, m.index - 60), m.index).split("\n").pop()!]);
  const out: MailLink[] = [];
  for (const [url, label] of found.slice(0, 200)) {
    let path: string;
    try { const u = new URL(url); if (u.username || u.password) continue; path = `${u.pathname}${u.search}`; } catch { continue; }
    const hay = `${label} ${path}`;
    if (/unsubscribe|uitschrijven|newsletter|nieuwsbrief/i.test(hay)) continue; // mailing lists, not the contract
    const kind = CANCEL.test(hay) ? "cancel" : PORTAL.test(hay) ? "portal" : null;
    if (kind && !out.some((l) => l.url === url)) out.push({ kind, url });
  }
  return mergeLinks(out);
}
/** At most two of each kind. */
export const mergeLinks = (all: MailLink[]): MailLink[] => (["cancel", "portal"] as const).flatMap((k) => [...new Map(all.filter((l) => l.kind === k).map((l) => [l.url, l])).values()].slice(0, 2));
