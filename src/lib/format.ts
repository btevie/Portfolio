/** Built once: making a formatter per date is slow when every finding carries dates. */
const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export function fmtDate(iso: string): string {
  const d = new Date(iso + "T00:00:00Z");
  // "2026-02-30" parses by rolling into March, so a date must read back as written.
  if (Number.isNaN(d.getTime()) || (/^\d{4}-\d{2}-\d{2}$/.test(iso) && d.toISOString().slice(0, 10) !== iso)) return iso || "—";
  return DAY.format(d);
}

/** ISO dates inside a sentence, written the way every screen writes dates. Dates inside a reference or file name are left alone. */
export const humanDates = (text: string): string => !text.includes("-") ? text : text.replace(/(?<![\w\-/.=#])\d{4}-\d{2}-\d{2}(?![\w\-/=]|\.\w)/g, (d) => fmtDate(d));

export const STATUS_LABEL = {
  flagged: "Flagged", disputed: "Disputed", vendor_responded: "Vendor responded",
  credit_issued: "Credit issued (pending)", recovered: "Recovered", dismissed: "Dismissed",
} as const;

/** Up to two capital letters from a name; tolerates empty or double spaces. */
export const initials = (name: string) => name.split(/\s+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join("").toUpperCase();

/** A share of a whole as text. Something small but real never reads as 0%. */
export const sharePct = (ratio: number): string => (ratio > 0 && ratio < 0.01 ? "<1%" : `${Math.round(ratio * 100)}%`);
