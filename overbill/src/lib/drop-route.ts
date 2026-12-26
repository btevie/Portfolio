import { detectPaste } from "@/lib/polish";

/** What a paste or drop looks like, so the person never has to pick a mode first. The reader still decides from the content; this only names it and nudges the safe defaults. */
export type DropKind = "invoice" | "statement" | "medical";
export const DROP_LABEL: Record<DropKind, string> = { invoice: "a bill", statement: "a statement", medical: "a medical bill" };

const MEDICAL_NAME = /\beob\b|explanation[\s_-]*of[\s_-]*benefits|medical|patient|hospital|clinic|insurer/i;
const STATEMENT_NAME = /statement|transactions?|bank|\.(?:csv|ofx|qif|mt940)$/i;

export function routeDrop(files: readonly { name: string }[], text: string): DropKind {
  if (!files.length) {
    const k = detectPaste(text);
    return k === "eob" ? "medical" : k === "csv" ? "statement" : "invoice";
  }
  const kinds = new Set<DropKind>(files.map((f) => (MEDICAL_NAME.test(f.name) ? "medical" : STATEMENT_NAME.test(f.name) ? "statement" : "invoice")));
  return kinds.size === 1 ? [...kinds][0] : "invoice"; // mixed: leave each file to the reader
}

/** One line for the toast after a drop, e.g. "Checking 2 files as a medical bill." */
export function dropMessage(kind: DropKind, files: number): string {
  return `Checking ${files > 1 ? `${files} files` : files === 1 ? "your file" : "what you pasted"} as ${DROP_LABEL[kind]}. It stays on this device.`;
}
