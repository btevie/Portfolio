import { normalizeDescription } from "../normalize";

/** A phone number written in line text: 7+ digits with the usual separators. */
export const PHONE = /(?:\+?\d[\d\s().-]{6,}\d)/g;

/** A line description reduced to what stays the same from month to month: no phone numbers, no dates, no case or punctuation. */
export const matchKey = (d: string): string => normalizeDescription(d.replace(PHONE, " ").replace(/\b\d{4}-\d{2}(-\d{2})?\b/g, " "));
