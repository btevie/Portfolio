import { describe, expect, it } from "vitest";
import { extractInvoice } from "./index";
import { checkLine } from "./line-repair";
import { looseRead } from "./loose";
import { conflictingFields, currenciesIn, quarantineReason } from "./quarantine";

const one = (n: string, vendor: string, date: string, money: string) => [`Hospital: ${vendor}`, `Invoice number: ${n}`, `Invoice date: ${date}`, "Due date: 2026-03-31", "Patient: A. Tester", `Consultation ${money}`, `Lab panel ${money}`, `Total due ${money}`].join("\n");
/** A reconstruction of the ADV-01 / 03 / 07 failure: three medical fixtures run together into one paste. */
const MERGED = [
  one("ADV-01", "Harbour Clinic", "2026-03-01", "HKD 18.5O"),
  one("ADV-03", "Amsterdam Medisch Centrum", "2026-03-04", "€18.5O"),
  one("ADV-07", "Lakeside Hospital", "2026-03-07", "USD 120.00"),
  "Pharmacy INR 450.00", "Dental £35.00",
].join("\n");
const read = (text: string) => extractInvoice({ kind: "text", text }, { defaultCurrency: "EUR" });

describe("merged ADV-01/03/07 medical fixtures", () => {
  it("is refused before anything is read into a bill", async () => {
    expect(currenciesIn(MERGED)).toEqual(["EUR", "GBP", "HKD", "INR", "USD"]);
    await expect(read(MERGED)).rejects.toThrow(/more than one bill.*EUR, GBP, HKD, INR, USD.*Nothing was checked or saved/);
  });
  it("is refused on conflicting values alone, when the currency is the same", async () => {
    const text = [one("ADV-01", "Harbour Clinic", "2026-03-01", "€18.50"), one("ADV-03", "Lakeside Hospital", "2026-03-04", "€18.50")].join("\n");
    expect(conflictingFields(text)).toEqual(["vendor", "invoice number", "invoice date"]);
    await expect(read(text)).rejects.toThrow(/two different values/);
  });
  it("does not carry one fixture into the next", async () => {
    await expect(read(MERGED)).rejects.toThrow();
    const clean = await read(one("ADV-07", "Lakeside Hospital", "2026-03-07", "USD 120.00"));
    expect(clean.currency).toBe("USD");
    expect(JSON.stringify(clean)).not.toMatch(/Harbour|Amsterdam|HKD|18\.5/);
  });
  it("warns once per misread figure, however often it repeats", () => {
    const notes = looseRead("Harbour Clinic\nLab panel 18.5O\nLab panel 18.5O\nX-ray 18.5O\nTotal 55.50").notes.filter((n) => n.includes('"18.5O"'));
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain("2 different lines");
  });
  it("vouches for no line while the bill does not reconcile", () => {
    const good = { description: "Lab panel", quantity: "1", unitPrice: "18.50", total: "18.50" };
    expect(checkLine(good).confidence).toBe("high");
    expect(checkLine(good, false)).toMatchObject({ confidence: "unreconciled" });
    expect(checkLine(good, false).reason).not.toContain("add up");
    expect(checkLine({ ...good, total: "20.00" }, false).fixes.length).toBeGreaterThan(0);
  });
});

describe("what is not quarantined", () => {
  it("allows a stated conversion between two currencies, not three", () => {
    const fx = "Hotel €100.00\nCharged USD 108.00 at exchange rate 1.08";
    expect(quarantineReason(fx, false)).toBeNull();
    expect(quarantineReason(`${fx}\nFee £2.00`, false)).not.toBeNull();
  });
  it("treats a bare $ as the dollar the bill names", () => {
    expect(currenciesIn("Visit $40.00\nTotal HKD 40.00")).toEqual(["HKD"]);
    expect(currenciesIn("Brief for 3 CAD files and a EUR account\nTotal €40.00")).toEqual(["EUR"]);
  });
  it("accepts one document that repeats its own values", () => {
    const text = `${one("ADV-01", "Harbour Clinic", "2026-03-01", "€18.50")}\nInvoice number: ADV-01\nInvoice date: 2026-03-01`;
    expect(quarantineReason(text, true)).toBeNull();
  });
});
