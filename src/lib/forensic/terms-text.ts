import type { ContractTerms } from "../types";

/** One line per limit, so the editor stays a few text boxes. Ceilings: `hosting = 0.10`. Volume bands: `hosting >= 1000 = 0.08`. */
const NUM = String.raw`\d{1,12}(?:\.\d{1,6})?`;
const CAP = new RegExp(`^(.{1,120}?)\\s*=\\s*(${NUM})$`);
const BAND = new RegExp(`^(.{1,120}?)\\s*>=\\s*(${NUM})\\s*=\\s*(${NUM})$`);
const lines = (t: string) => t.split("\n").map((l) => l.trim()).filter(Boolean);

export function parseCaps(text: string): { caps: NonNullable<ContractTerms["caps"]>; bad: string[] } {
  const caps: NonNullable<ContractTerms["caps"]> = [], bad: string[] = [];
  for (const l of lines(text)) { const m = CAP.exec(l); if (m && m[1].trim()) caps.push({ id: `cap-${caps.length + 1}`, match: m[1].trim(), maxUnitPrice: m[2] }); else bad.push(l); }
  return { caps, bad };
}
export function parseBands(text: string): { bands: NonNullable<ContractTerms["bands"]>; bad: string[] } {
  const bands: NonNullable<ContractTerms["bands"]> = [], bad: string[] = [];
  for (const l of lines(text)) { const m = BAND.exec(l); if (m && m[1].trim()) bands.push({ id: `band-${bands.length + 1}`, match: m[1].trim(), fromQty: m[2], maxUnitPrice: m[3] }); else bad.push(l); }
  return { bands, bad };
}
export const capsText = (t?: ContractTerms): string => (t?.caps ?? []).map((c) => `${c.match} = ${c.maxUnitPrice}`).join("\n");
export const bandsText = (t?: ContractTerms): string => (t?.bands ?? []).map((b) => `${b.match} >= ${b.fromQty} = ${b.maxUnitPrice}`).join("\n");
