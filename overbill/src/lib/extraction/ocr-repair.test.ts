import { describe, expect, it } from "vitest";
import { cleanOcrLines, fixAmountDigits, lastOcrRepairs } from "./ocr-clean";
import { parseText } from "./parsers";
import { pdfLinesToText } from "./pdf-layout";
import { reconcile } from "./reconcile";

describe("OCR digit-confusion repair", () => {
  it.each([
    ["Totaal 12, 7O", "Totaal 12,70"],
    ["Totaal 12 ,70", "Totaal 12,70"],
    ["Koffie 3.5O", "Koffie 3.50"],
    ["Totaal 1.2S0,OO", "Totaal 1.250,00"],
    ["Totaal €l2,50", "Totaal €12,50"],
    ["Taart B,50", "Taart 8,50"],
  ])("%s -> %s", (raw, want) => expect(fixAmountDigits(raw)).toBe(want));
  it("leaves invoice numbers, IBANs and words alone", () => {
    for (const keep of ["Invoice INV-2026-O1", "IBAN NL91ABNA0417164300", "Ref SO-BB-2026", "Item 5, Ok thanks", "Order OS-12 Bsl"]) expect(fixAmountDigits(keep), keep).toBe(keep);
  });
  it("records exactly which amount it repaired, so a guess is never silent", () => {
    cleanOcrLines(["Koffie 3.5O", "Totaal €12.70"]);
    expect(lastOcrRepairs).toEqual([{ before: "3.5O", after: "3.50" }]);
    cleanOcrLines(["Totaal €12.70"]);
    expect(lastOcrRepairs).toEqual([]);
  });
  it("a repaired receipt whose lines still add up reconciles; one that does not is reported as off", () => {
    const good = parseText(pdfLinesToText(cleanOcrLines(["Bean There", "Receipt #4471", "Flat white 2 3.50 7.00", "Croissant 1 3.50 3.50", "Total due: €10, 5O"])), "EUR", "ocr");
    expect(good.total).toBe("10.50");
    expect(reconcile(good).status).toBe("ok");
    const bad = parseText(pdfLinesToText(cleanOcrLines(["Bean There", "Receipt #4471", "Flat white 2 3.50 7.00", "Croissant 1 3.50 3.50", "Total due: €1O.8O"])), "EUR", "ocr");
    expect(bad.total).toBe("10.80");
    expect(reconcile(bad).status).toBe("off");
  });
});
