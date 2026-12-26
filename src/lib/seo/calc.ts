/** The free calculators. Everything is counted in whole cents (BigInt), so no floating-point drift. */

/** "1.234,56", "1,234.56", "12,5" and "-3" all read; anything ambiguous or with more than two decimals is refused. */
export function toCents(input: string): bigint | null {
  const s = input.trim().replace(/^[€$£]\s*/, "");
  const m = /^(-)?(\d+|\d{1,3}(?:([.,])\d{3})(?:\3\d{3})*)(?:([.,])(\d{1,2}))?$/.exec(s);
  if (!m || (m[3] && m[3] === m[4])) return null;
  const whole = BigInt(m[3] ? m[2].split(m[3]).join("") : m[2]);
  const cents = whole * BigInt(100) + BigInt((m[5] ?? "").padEnd(2, "0"));
  return m[1] ? -cents : cents;
}

export function fromCents(c: bigint): string {
  const abs = c < BigInt(0) ? -c : c;
  return `${c < BigInt(0) ? "-" : ""}${abs / BigInt(100)}.${String(abs % BigInt(100)).padStart(2, "0")}`;
}

export function promoIncrease(promo: bigint, now: bigint) {
  return { perBill: now - promo, perYear: (now - promo) * BigInt(12) };
}

/** 13 charges of 28 days (364 days) against 12 monthly ones at the same price. */
export function fourWeekCycle(price: bigint) {
  return { perYear13: price * BigInt(13), perYear12: price * BigInt(12), extra: price };
}

export function eobGap(providerAsks: bigint, eobSaysYouOwe: bigint, alreadyPaid: bigint) {
  return providerAsks - (eobSaysYouOwe - alreadyPaid);
}

export type Repeat = { text: string; times: number; extra: bigint };
/** One charge per line. A repeat is the same words and the same amount (spacing and capitals ignored). */
export function repeatedLines(input: string): { repeats: Repeat[]; read: number; skipped: string[] } {
  const seen = new Map<string, { text: string; times: number; cents: bigint }>();
  const skipped: string[] = [];
  let read = 0;
  for (const raw of input.split(/\r?\n/)) {
    const line = raw.trim().replace(/\s+/g, " ");
    if (!line) continue;
    const m = /^(.*?)[\s;|]+([€$£]?\s?-?\d[\d.,]*)$/.exec(line);
    const cents = m ? toCents(m[2]) : null;
    if (!m || cents === null) { skipped.push(line); continue; }
    read++;
    const key = `${m[1].toLowerCase()}|${cents}`;
    const hit = seen.get(key);
    if (hit) hit.times++; else seen.set(key, { text: line, times: 1, cents });
  }
  return { read, skipped, repeats: [...seen.values()].filter((v) => v.times > 1).map((v) => ({ text: v.text, times: v.times, extra: v.cents * BigInt(v.times - 1) })) };
}
