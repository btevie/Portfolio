import { describe, expect, it } from "vitest";
import { createSeedState } from "./data/seed";
import { auditAll } from "./data/selectors";
import { draftNoteNl, looksDutch } from "./dispute-nl";
import { buildInvoice } from "./extraction/build";
import { MESSY_EXAMPLES, parseText } from "./extraction/parsers";

describe("Dutch dispute note", () => {
  it("writes a Dutch bill's finding in Dutch, with no English left in it", () => {
    const state = createSeedState();
    const { invoice, newVendor } = buildInvoice(parseText(MESSY_EXAMPLES[3].text, "EUR"), state);
    state.invoices.push(invoice); if (newVendor) state.vendors.push(newVendor);
    const findings = auditAll(state)[invoice.id].findings.filter((f) => !f.informational);
    expect(looksDutch(invoice)).toBe(true);
    const note = draftNoteNl(invoice, findings, {}, "Sam");
    expect(note).toContain("De bedragen tellen niet op.");
    expect(note).toMatch(/€\s175,96/);
    expect(note).not.toMatch(/\b(the|please|invoice|total differs)\b/i);
  });
});
