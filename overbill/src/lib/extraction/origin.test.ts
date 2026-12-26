import { describe, expect, it } from "vitest";
import { createSeedState } from "../data/seed";
import { parseStoredState } from "../data/validate-state";
import { buildInvoice } from "./build";
import { parseText } from "./parsers";
import { buildOrigin } from "./origin";

const TEXT = "Brightline Telecom\nInvoice INV-2026-0042\nInvoice date 2026-11-02\nDue date 2026-11-30\nBroadband 1 x 40.00 = 40.00\nMobile 1 x 20.00 = 20.00\nTotal 60.00";

describe("bill origin", () => {
  it("keeps the file name and the source line of each value, not the whole text", () => {
    const e = { ...parseText(TEXT, "EUR"), rawText: TEXT };
    const o = buildOrigin(e, "november.txt")!;
    expect(o.file).toBe("november.txt");
    expect(o.snippets.find((s) => s.field === "Total")?.text).toBe("Total 60.00");
    expect(o.snippets.find((s) => s.field === "Invoice date")?.text).toBe("Invoice date 2026-11-02");
    expect(o.snippets.every((s) => s.text.length <= 160 && !s.text.includes("\n"))).toBe(true);
    expect(o.snippets.length).toBeLessThanOrEqual(12);
  });
  it("still records the file when no text is available (a photo or a PDF read elsewhere)", () => {
    const e = parseText(TEXT, "EUR");
    expect(buildOrigin({ ...e, rawText: undefined }, "scan.jpg")).toEqual({ file: "scan.jpg", read: "text", snippets: [] });
    expect(buildOrigin({ ...e, rawText: undefined }, "")).toBeUndefined();
  });
  it("is stored on the built bill, stays outside the integrity seal and survives validation", () => {
    const e = { ...parseText(TEXT, "EUR"), rawText: TEXT };
    const { invoice } = buildInvoice(e, createSeedState(), 1, "november.txt");
    expect(invoice.origin?.file).toBe("november.txt");
    const state = { ...createSeedState(), invoices: [invoice] };
    const back = parseStoredState(JSON.stringify(state))!;
    expect(back.state.invoices.find((i) => i.id === invoice.id)?.origin).toEqual(invoice.origin);
  });
  it("drops a malformed origin but keeps the bill", () => {
    const e = { ...parseText(TEXT, "EUR"), rawText: TEXT };
    const { invoice } = buildInvoice(e, createSeedState(), 1, "a.txt");
    const bad = { ...createSeedState(), invoices: [{ ...invoice, origin: { file: "x", snippets: [{ field: "Total", text: "y".repeat(5000) }] } }] };
    const back = parseStoredState(JSON.stringify(bad))!;
    const kept = back.state.invoices.find((i) => i.id === invoice.id);
    expect(kept).toBeDefined();
    expect(kept?.origin).toBeUndefined();
  });
});
