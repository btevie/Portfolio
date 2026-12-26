/**
 * Multi-page and account-style bills restate money that is not a charge of this period: balances carried over, payments received,
 * page subtotals and running totals. These are recognised here so no reader adds them to the bill's own charges.
 */

/** Money carried over from an earlier bill. */
export const EARLIER = /\b(previous\s+(?:balance|amount\s+due|statement\s+balance)|prior\s+balance|balance\s+(?:brought\s+|carried\s+)?forward|balance\s+(?:from|on)\s+(?:your\s+)?(?:last|previous)\s+(?:bill|statement|invoice)|opening\s+balance|vorig\s+saldo|openstaand\s+saldo|saldo\s+vorige\s+(?:periode|factuur)|solde\s+ant[eé]rieur|saldo\s+anterior)\b/i;

/** Money already paid. A bare "voorschot" or "deposit" can be the charge itself, so those count only with a minus sign. */
export const PAID = /\b(payments?\s+(?:received|made)|less\s+payments?|(?:your\s+)?last\s+payment|thank\s+you\s+for\s+your\s+payment|payment\s*[-–]\s*thank\s+you|(?:already|amount)\s+paid|(?:reeds|al)\s+(?:betaald|voldaan)|(?:ontvangen\s+betaling(?:en)?|betaling(?:en)?\s+ontvangen)|betaald\s+voorschot|deposit\s+(?:paid|received)|acompte\s+vers[eé])\b/i;

/** Running totals printed at a page break: they repeat lines that are already listed. ("Transport" alone is a real charge.)
 * "Übertrag" has its own guard: \b never matches before a non-ASCII letter, so it was read as a charge. */
export const PAGE_CARRY = /(?:\b|(?<![A-Za-z])(?=ü))(page\s+(?:sub[\s-]?)?total|sub[\s-]?total\s*(?:for\s+)?(?:this\s+)?(?:page\b|\(page)|(?:total\s+|amount\s+|sub[\s-]?total\s+)?(?:carried|brought)\s+forward|[uü]bertrag|transporteren|per\s+transport|transport\s+(?:naar|van)\s+(?:pagina|blad))/i;

/** "Current charges 50.00" restates the lines below or above it. Only used when nothing else gives a total. */
export const CURRENT_CHARGES = /^\s*(?:total\s+(?:of\s+)?)?(?:new|current)\s+charges\b/i;

/** A table row that IS a balance or a payment (the label opens the description), in the pipe or CSV formats. */
const CARRIED_ROW = new RegExp(`^\\s*(?:${EARLIER.source}|${PAID.source}|${PAGE_CARRY.source})`, "i");
export const isCarriedRow = (description: string): boolean => CARRIED_ROW.test(description);
/** A page running total repeats other rows, so it changes no figure; a balance or payment may be inside the stated total. */
export const isPageCarry = (description: string): boolean => PAGE_CARRY.test(description) && !EARLIER.test(description);

/**
 * The earlier balance and the payments a bill prints, signed, as plain decimals. Kept with the saved bill so the next one can be checked
 * against it. Two different earlier balances on one bill say nothing, so neither is kept.
 */
export function carriedFigures(text: string, read: (raw: string) => string | null): { priorBalance?: string; priorPayments?: string } {
  const previous = new Set<string>(), paid = new Map<string, string>();
  for (const source of text.split("\n").slice(0, 600)) {
    const line = source.trim();
    if (line.length > 300) continue;
    const early = EARLIER.test(line);
    if (!early && !PAID.test(line)) continue;
    const m = /(\(?\s?[-−]?\s?(?:[€$£]|EUR|USD|GBP)?\s?[-−]?\s?)(\d[\d.,']*[.,]\d{2})\s?(\)|[-−]|CR\b)?\s*\|?\s*$/.exec(line);
    const value = m && read(m[2]);
    if (!value) continue;
    const negative = /[-−(]/.test(m[1]) || Boolean(m[3]);
    if (early) previous.add(negative && /[1-9]/.test(value) ? `-${value}` : value);
    else paid.set(line.toLowerCase().replace(/\s+/g, " "), value);
  }
  const cents = [...paid.values()].reduce((a, v) => { const [w, f = ""] = v.split("."); return a + BigInt(w) * BigInt(100) + BigInt(f.padEnd(2, "0").slice(0, 2)); }, BigInt(0));
  return {
    ...(previous.size === 1 ? { priorBalance: [...previous][0] } : {}),
    ...(paid.size ? { priorPayments: `${cents / BigInt(100)}.${String(cents % BigInt(100)).padStart(2, "0")}` } : {}),
  };
}
