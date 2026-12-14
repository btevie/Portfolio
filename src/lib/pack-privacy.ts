import { looksHealthRelated } from "./extraction/ai/health-screen";

/** Every piece of text in a value, however deeply it is nested. */
const strings = (v: unknown): string[] => (typeof v === "string" ? [v] : v && typeof v === "object" ? Object.values(v).flatMap(strings) : []);

/** Medical bills are never sent to the server: marked as one, tracked as one, or reading like one. */
export const isMedicalPack = (marked: boolean, content: unknown): boolean => marked || looksHealthRelated(strings(content).join("\n"));

/** Only the words that occur in what is sent. The full list holds names and numbers from other bills, medical ones included. */
export const termsInPack = (terms: string[], content: unknown): string[] => {
  const text = strings(content).join("\n").toLowerCase();
  return terms.filter((t) => text.includes(t.toLowerCase()));
};
