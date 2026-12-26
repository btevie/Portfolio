/**
 * Deterministic rewrites of the golden cases. "Same" ones say the same thing in other characters and must read identically. "Damaged"
 * ones lose a sign, a point or a digit, as a bad photo does: the reader must refuse, hold, or still get the figures exactly right.
 */
import type { Fixture } from "./schema";

type Edit = (text: string) => string;
/** The last amount with two decimals that is on a line naming something other than a total. */
const onLastAmount = (change: (amount: string) => string): Edit => (text) => {
  const rows = text.split("\n");
  for (let i = rows.length - 1; i >= 0; i--) {
    if (/total|totaal|due|balance|tax|vat|btw/i.test(rows[i])) continue;
    const found = [...rows[i].matchAll(/\d+[.,]\d{2}(?!\d)/g)].at(-1);
    if (!found) continue;
    rows[i] = rows[i].slice(0, found.index) + change(found[0]) + rows[i].slice(found.index + found[0].length);
    break;
  }
  return rows.join("\n");
};

export const SAME: Record<string, Edit> = {
  "unicode-minus": (t) => t.replace(/-(?=[€$£]?\d[\d.,]*[.,]\d{2})/g, "\u2212"),
  fullwidth: (t) => t.replace(/\d+[.,]\d{2}(?!\d)/g, (m) => m.replace(/[0-9.,]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0))),
  nbsp: (t) => t.replace(/ /g, "\u00a0"),
};
export const DAMAGED: Record<string, Edit> = {
  "minus-lost": (t) => t.replace(/[-\u2212](?=[€$£]?\d[\d.,]*[.,]\d{2})/g, ""),
  "point-lost": onLastAmount((a) => a.replace(/[.,](?=\d{2}$)/, "")),
  "digit-changed": onLastAmount((a) => String((Number(a[0]) + 3) % 10) + a.slice(1)),
};

/** Only cases the edit actually changes, from cases the reader is expected to get right. */
export function mutate(corpus: readonly Fixture[], edits: Record<string, Edit>): Fixture[] {
  return corpus.filter((f) => f.status === "verified").flatMap((f) => Object.entries(edits).flatMap(([name, edit]) => {
    const text = edit(f.input.text);
    return text === f.input.text ? [] : [{ ...f, id: `${f.id}--${name}`, series: undefined, eob: undefined, input: { ...f.input, text } }];
  }));
}
