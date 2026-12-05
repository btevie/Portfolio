import { describe, expect, it } from "vitest";
import { cleanOcrLines, diagnoseOcr, fixAmountDigits, scoreOcr } from "./ocr-clean";
import { looseRead } from "./loose";

describe("OCR repair", () => {
  it("repairs look-alike characters inside amounts only", () => {
    expect(fixAmountDigits("Total 1O5.5O")).toBe("Total 105.50");
    expect(fixAmountDigits("Hosting 12l.S0")).toBe("Hosting 121.50");
    expect(fixAmountDigits("SOLID BOSS 12.50")).toBe("SOLID BOSS 12.50");
  });
  it("closes spaces inside decimals and fixes a misread euro sign", () => {
    expect(cleanOcrLines(["Total 12 .50"])).toEqual(["Total 12.50"]);
    expect(cleanOcrLines(["Total E45,00"])).toEqual(["Total €45,00"]);
  });
  it("scores a real invoice far above noise", () => {
    expect(scoreOcr("Invoice 123\nTotal 45.00\nVAT 9.45\nAmount due 54.45")).toBeGreaterThan(scoreOcr("~~ ^^ ¬¬ ¦¦ §§ ©©"));
  });
  it("explains why a read failed", () => {
    expect(diagnoseOcr("", { width: 400, height: 300 }).message).toMatch(/small/);
    expect(diagnoseOcr("", { width: 3000, height: 2000, contrast: 20 }).message).toMatch(/dark/);
    expect(diagnoseOcr("Total 10.00").ok).toBe(true);
  });
});

describe("medical bills", () => {
  const text = "City Hospital\nStatement date 03/11/2026\n99213 Office visit 150.00\n85025 Blood count 40.00\nInsurance adjustment 60.00\nPatient responsibility 130.00";
  it("keeps procedure codes out of quantities and finds the patient balance", () => {
    const r = looseRead(text, "USD");
    expect(r.lines.map((l) => l.total)).toEqual(["150.00", "40.00"]);
    expect(r.lines.every((l) => l.quantity === "1")).toBe(true);
    expect(r.total).toBe("130.00");
    expect(r.discounts).toBe("60.00");
  });
});

import { parseText } from "./parsers";
describe("two labelled dates on one line", () => {
  it("reads invoice and due date separately", () => {
    const r = parseText("Vendor: Acme\nInvoice No: A-1\nInvoice date: 2026-11-12   Due date: 2026-11-26\nHosting | 1 | 10.00 | 10.00\nTotal: 10.00", "EUR");
    expect(r.date).toBe("2026-11-12");
    expect(r.dueDate).toBe("2026-11-26");
  });
});

// ───────── Vision pipeline, layout, digit repair and ensemble (adversarial) ─────────
import { balances, repairByArithmetic, applyArithmeticRepair, variants } from "./ocr-arithmetic";
import { fixSplitDecimals, fixStructuredTokens } from "./ocr-clean";
import { clusterRows, columnRows, priceRows, type OcrWord } from "./ocr-layout";
import { consistency, fuseHypotheses } from "./ocr-ensemble";
import { BLUR_MESSAGE, buildPasses, cropBorders, estimateSkew, laplacianVariance, makeGray, meanLuminance, rotateGray, sauvola, triage, VisionRejected, type Gray } from "./vision-preprocess";
import type { ExtractedInvoice } from "./types";

/** A fake page: `rows` horizontal bars of "text" on a background; optionally light-on-dark. */
function page(w = 400, h = 300, rows = 12, dark = false): Gray {
  const g = makeGray(w, h, dark ? 25 : 235);
  for (let r = 0; r < rows; r++) {
    const y0 = 20 + r * Math.floor((h - 40) / rows);
    for (let y = y0; y < y0 + 8; y++) for (let x = 30; x < w - 30; x++) if ((x * 7 + r * 3) % 5 < 3) g.data[y * w + x] = dark ? 230 : 20;
  }
  return g;
}

const inv = (over: Partial<ExtractedInvoice> = {}): ExtractedInvoice => ({
  vendorName: "Acme", number: "A-1", date: "2026-05-01", dueDate: "2026-05-31", currency: "EUR",
  lines: [
    { description: "Hosting", quantity: "3", unitPrice: "12.50", total: "37.50", kind: "item" },
    { description: "Support", quantity: "1", unitPrice: "80.00", total: "80.00", kind: "item" },
  ],
  subtotal: "117.50", discounts: "0", fees: "0", taxAmount: "24.68", total: "142.18", lowConfidence: [], method: "ocr", ...over,
});

describe("image triage (fail closed)", () => {
  it("accepts a crisp page", () => { expect(triage(page()).verdict).not.toBe("unreadable"); });
  it("refuses a flat, blurred image with advice instead of guessing", () => {
    const blur = makeGray(400, 300, 140); blur.data.forEach((_, i) => { blur.data[i] = 140 + (i % 7); });
    const t = triage(blur);
    expect(t.verdict).toBe("unreadable");
    expect(() => buildPasses(blur)).toThrow(VisionRejected);
    expect(t.message).toBeTruthy();
    expect([BLUR_MESSAGE].join()).toMatch(/too blurry/);
  });
  it("refuses a washed-out image", () => { expect(triage(makeGray(400, 300, 200)).verdict).toBe("unreadable"); });
  it("sharpness is higher for crisp text than for the same text blurred", () => {
    const sharp = page(), soft = makeGray(sharp.w, sharp.h);
    for (let y = 1; y < sharp.h - 1; y++) for (let x = 1; x < sharp.w - 1; x++) { let s = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += sharp.data[(y + dy) * sharp.w + x + dx]; soft.data[y * sharp.w + x] = s / 9; }
    expect(laplacianVariance(sharp)).toBeGreaterThan(laplacianVariance(soft) * 3);
  });
});

describe("vision preprocessing", () => {
  it("detects dark mode and adds the inverted read, with dark text on a light page for the main passes", () => {
    const p = buildPasses(page(400, 300, 12, true));
    expect(p.triage.dark).toBe(true);
    expect(p.passes.map((x) => x.label)).toContain("C-inverted");
    expect(meanLuminance(p.passes[0].gray)).toBeGreaterThan(150);
  });
  it("binarises uneven lighting: a shadow gradient does not swallow the text", () => {
    const g = page(); for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) g.data[y * g.w + x] = Math.round(g.data[y * g.w + x] * (0.35 + 0.65 * (x / g.w)));
    const bw = sauvola(g);
    const inkLeft = bw.data.filter((v, i) => v === 0 && i % g.w < g.w / 3).length;
    expect(inkLeft).toBeGreaterThan(200);
    expect(bw.data.filter((v) => v === 0).length).toBeLessThan(g.data.length * 0.5);
  });
  it("estimates and removes a slant of a few degrees", () => {
    const skewed = rotateGray(page(500, 360, 14), 6);
    const est = estimateSkew(skewed);
    expect(Math.abs(Math.abs(est) - 6)).toBeLessThanOrEqual(1.5);
    expect(Math.abs(estimateSkew(rotateGray(skewed, est)))).toBeLessThan(1.5);
  });
  it("leaves a level page alone", () => { expect(estimateSkew(page(500, 360, 14))).toBe(0); });
  it("trims phone status bars and letterbox bars", () => {
    const body = page(300, 200), g = makeGray(300, 280, 0);
    for (let y = 0; y < 200; y++) for (let x = 0; x < 300; x++) g.data[(y + 40) * 300 + x] = body.data[y * 300 + x];
    const c = cropBorders(g);
    expect(c.h).toBeLessThan(280 - 40);
    expect(c.w).toBeLessThanOrEqual(300);
  });
});

describe("2D row reconstruction", () => {
  const w = (text: string, x0: number, y0: number, x1 = x0 + text.length * 8, y1 = y0 + 12): OcrWord => ({ text, x0, y0, x1, y1, conf: 90 });
  it("groups by vertical overlap even when words arrive scrambled and slightly raised", () => {
    const words = [w("12.50", 520, 53), w("Hosting", 20, 50), w("Support", 20, 80), w("80.00", 520, 76), w("pro", 90, 51)];
    const rows = clusterRows(words).map((r) => r.map((x) => x.text).join(" "));
    expect(rows).toEqual(["Hosting pro 12.50", "Support 80.00"]);
  });
  it("pairs each right-column price with its own description, never the neighbouring line", () => {
    const words = [w("Hosting", 20, 50), w("12.50", 540, 52), w("Support", 20, 80), w("Tax", 20, 110), w("80.00", 540, 83), w("21.00", 540, 109), w("Page", 20, 400), w("1", 200, 400, 210, 412), w("(700.00)", 560, 400)];
    const pairs = priceRows(words, 640).map((r) => [r.description, r.price]);
    expect(pairs).toContainEqual(["Hosting", "12.50"]);
    expect(pairs).toContainEqual(["Support", "80.00"]);
    expect(pairs).toContainEqual(["Tax", "21.00"]);
  });
  it("keeps a priced row together in reading order for a scrambled multi-column table", () => {
    const words = [w("Qty", 20, 10), w("Item", 80, 10), w("Price", 500, 10), w("2", 20, 40, 28), w("Widget", 80, 41), w("20.00", 500, 40), w("1", 20, 70, 28), w("Gadget", 80, 71), w("5.00", 500, 69)];
    expect(columnRows(words.reverse())).toEqual(["Qty  Item  Price", "2  Widget  20.00", "1  Gadget  5.00"]);
  });
});

describe("numeric-context repair", () => {
  it("fixes confusions in price, tax and quantity-like amounts but never in words", () => {
    expect(cleanOcrLines(["Hosting S9.9B", "BTW 21% 2l,OO", "SOLID BOSS", "€14,5O"])).toEqual(["Hosting 59.98", "BTW 21% 21,00", "SOLID BOSS", "€14,50"]);
  });
  it("restores a lost decimal separator only after a currency sign or price word", () => {
    expect(fixSplitDecimals("Totaal € 12 70")).toBe("Totaal € 12.70");
    expect(fixSplitDecimals("Totaal 45 00")).toBe("Totaal 45.00");
    expect(fixSplitDecimals("Kamer 3 20 personen")).toBe("Kamer 3 20 personen");
  });
  it("repairs letters inside an IBAN and a date", () => {
    expect(fixStructuredTokens("IBAN NL91ABNA04l7l64300")).toBe("IBAN NL91ABNA0417164300");
    expect(fixStructuredTokens("Datum 1O-O5-2O26")).toBe("Datum 10-05-2026");
    expect(fixStructuredTokens("Hello World")).toBe("Hello World");
  });
});

describe("arithmetic digit recovery", () => {
  it("balances the clean fixture", () => { expect(balances(inv())).toBe(true); });
  it("repairs 8 read as 3 in a line total, verified by exact math", () => {
    const bad = inv({ lines: [inv().lines[0], { ...inv().lines[1], total: "30.00" }] });
    const r = repairByArithmetic(bad);
    expect(r.status).toBe("repaired");
    expect(r.invoice.lines[1].total).toBe("80.00");
    expect(applyArithmeticRepair(bad).notes?.join(" ")).toMatch(/OCR digit repaired & verified by exact invoice math/);
  });
  it("does not guess between a misread total and a misread tax amount: it flags both", () => {
    // 142.16 could be a total read 6-for-8, or a tax of 24.66 read 8-for-6. Both balance, so nothing is changed.
    const r = repairByArithmetic(inv({ total: "142.16" }));
    expect(r.status).toBe("ambiguous");
    expect(r.invoice.total).toBe("142.16");
    expect(r.candidates).toEqual(expect.arrayContaining(["total", "taxAmount"]));
  });
  it("recovers a lost decimal point in a unit price", () => {
    const bad = inv({ lines: [{ ...inv().lines[0], unitPrice: "1250" }, inv().lines[1]] });
    expect(repairByArithmetic(bad).invoice.lines[0].unitPrice).toBe("12.50");
  });
  it("lists candidate digit confusions", () => { expect(variants("85")).toEqual(expect.arrayContaining(["35", "65", "86"])); });
  it("leaves an invoice that cannot be explained by one digit untouched and does not claim a repair", () => {
    const bad = inv({ total: "999.99" });
    const r = repairByArithmetic(bad);
    expect(r.status).toBe("unbalanced");
    expect(r.invoice.total).toBe("999.99");
  });
});

describe("ensemble fusion", () => {
  const word = (text: string, y: number, conf: number, x = 20): OcrWord => ({ text, x0: x, y0: y, x1: x + text.length * 8, y1: y + 12, conf });
  const hyp = (label: string, rows: [string, string, number][]): { label: string; text: string; words: OcrWord[] } => {
    const words = rows.flatMap(([d, p, c], i) => [word(d, 20 + i * 30, c), word(p, 20 + i * 30, c, 500)]);
    return { label, text: rows.map(([d, p]) => `${d} ${p}`).join("\n"), words };
  };
  it("prefers the read whose arithmetic reconciles", () => {
    const good = "Hosting 3 12.50 37.50\nSupport 1 80.00 80.00\nTotal 117.50";
    const bad = "Hosting 3 12.50 37.80\nSupport 1 80.00 80.00\nTotal 117.50";
    expect(consistency(good)).toBeGreaterThan(consistency(bad));
  });
  it("takes a clearer row from the second read but keeps the rest", () => {
    const a = hyp("A", [["Hosting", "37.B0", 40], ["Support", "80.00", 92], ["Total", "117.50", 90]]);
    const b = hyp("B", [["Hosting", "37.50", 91], ["Support", "80.OO", 30], ["Total", "117.50", 88]]);
    const f = fuseHypotheses([a, b]);
    expect(f.text).toContain("37.50");
    expect(f.text).not.toContain("37.B0");
  });
  it("returns nothing for empty reads", () => { expect(fuseHypotheses([{ label: "A", text: "  ", words: [] }]).text).toBe(""); });
});
