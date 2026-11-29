import { it } from "vitest"; import { appendFileSync } from "node:fs";
import { auditInvoice } from "../engine";
import { ctx, invoice, line, monthly, vendor } from "./fixtures";
const show = (name: string, inv: any, hist: any[], v = vendor) => { const r = auditInvoice(inv, ctx([...hist, inv], v)); appendFileSync("/private/tmp/claude-501/-Users-btevie/3b83bfa4-f04b-4f73-b5b7-3907a5d0a8d8/scratchpad/out.txt", name + " " + JSON.stringify(r.findings.map((f) => f.id.split(":").slice(1).join(":") + (f.informational ? "(i)" : "") + "/" + f.confidence)) + "\n"); };
it("x", () => {
  let h = monthly(["100", "100", "100", "100", "100", "100"]);
  show("clean", monthly(["100"], { startMonth: 7 })[0], h);
  show("jump", monthly(["160"], { startMonth: 7 })[0], h);
  h = monthly(["100", "101", "103", "104", "106", "108"]);
  show("drift", monthly(["125"], { startMonth: 7 })[0], h);
  show("novel", invoice({ date: "2026-07-01", lines: [line("Plan", "1", "100"), line("Zxqv surcharge quorum", "1", "40")] }), monthly(["100", "100", "100", "100", "100", "100"]));
  show("arith", invoice({ lines: [line("Seats", "12", "9.50", { total: "124.00" })] }), []);
  show("collection fee", invoice({ lines: [line("Plan", "1", "100"), line("Incassokosten", "1", "90", { kind: "fee" })] }), []);
  const hv = monthly(["100", "200", "150", "120", "180", "130"]);
  show("variable", monthly(["900"], { startMonth: 7 })[0], hv, { ...vendor, billing: "variable" });
  show("hike2026", invoice({ date: "2026-10-01", lines: [line("Plan", "1", "130")] }), [invoice({ date: "2025-10-01", lines: [line("Plan", "1", "100")] })]);
  show("hike2027", invoice({ date: "2027-10-01", lines: [line("Plan", "1", "130")] }), [invoice({ date: "2026-10-01", lines: [line("Plan", "1", "100")] })]);
  show("usd", invoice({ currency: "USD", date: "2026-10-01", lines: [line("Plan", "1", "130")] }), [invoice({ currency: "USD", date: "2025-10-01", lines: [line("Plan", "1", "100")] })]);
});
