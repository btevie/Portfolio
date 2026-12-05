import { describe, expect, it } from "vitest";
import { MESSY_EXAMPLES, parseText } from "./parsers";
import { buildInvoice } from "./build";
import { createSeedState } from "../data/seed";
import { auditAll } from "../data/selectors";

describe("messy examples raise the finding they advertise", () => {
  it.each([["An energy bill", "arithmetic|tax"], ["A dentist invoice", "duplicate"], ["A phone plan", "tax"]])("%s", (prefix, rule) => {
    const ex = MESSY_EXAMPLES.find((x) => x.label.includes(prefix))!;
    const state = createSeedState();
    const { invoice, newVendor } = buildInvoice(parseText(ex.text, "EUR"), state);
    state.invoices.push(invoice); if (newVendor) state.vendors.push(newVendor);
    const ids = (auditAll(state)[invoice.id]?.findings ?? []).map((f) => f.ruleId);
    expect(ids.join(",")).toMatch(new RegExp(rule));
  });
});
