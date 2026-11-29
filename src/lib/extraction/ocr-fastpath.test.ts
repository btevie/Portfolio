import { describe, expect, it } from "vitest";
import { firstReadIsSufficient, type Hypothesis } from "./ocr-ensemble";

const w = (conf: number) => [{ text: "x", x0: 0, y0: 0, x1: 1, y1: 1, conf }];
const BALANCED = "Factuur 2026-1\nHosting 2 x 10,00 20,00\nSupport 1 x 5,00 5,00\nSubtotaal 25,00\nBTW 21% 5,25\nTotaal 30,25";
const WRONG = BALANCED.replace("Totaal 30,25", "Totaal 30,75");

describe("OCR fast path", () => {
  it("never skips the ensemble for low word confidence", () => {
    expect(firstReadIsSufficient({ label: "a", text: BALANCED, words: w(60) } as Hypothesis, 0)).toBe(false);
  });
  it("never skips the ensemble when the total does not reconcile", () => {
    expect(firstReadIsSufficient({ label: "a", text: WRONG, words: w(95) } as Hypothesis, 0)).toBe(false);
  });
  it("never skips when nothing is checkable", () => {
    expect(firstReadIsSufficient({ label: "a", text: "Totaal 30,25", words: w(95) } as Hypothesis, 0)).toBe(false);
  });
  it("skips only for a confident, readable, fully reconciling read", () => {
    expect(firstReadIsSufficient({ label: "a", text: BALANCED, words: w(95) } as Hypothesis, 0)).toBe(true);
  });
});
