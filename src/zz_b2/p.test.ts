import { it } from "vitest";
import { looseAmount } from "../lib/extraction/loose";
it("p", () => {
  const MONEY = /(?:[€$£¥]\s?)?\d+(?:[., ]\d{3})*(?:[.,]\d{1,2})?(?:\s?[€$£])?/g;
  console.log([..."Dakwerk 1 250,00".matchAll(MONEY)].map((m) => m[0]), looseAmount("1 250,00"), looseAmount("1 512,50"));
});
