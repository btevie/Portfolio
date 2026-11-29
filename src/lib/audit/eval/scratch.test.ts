import { it } from "vitest"; import { appendFileSync } from "node:fs";
import { auditInvoice } from "../engine";
import { ctx, invoice, line, monthly, vendor } from "./fixtures";
const show = (name: string, inv: any, hist: any[], v = vendor) => { const r = auditInvoice(inv, ctx([...hist, inv], v)); appendFileSync("/private/tmp/claude-501/-Users-btevie/3b83bfa4-f04b-4f73-b5b7-3907a5d0a8d8/scratchpad/out.txt", name + " " + JSON.stringify(r.findings.map((f) => f.id.split(":").slice(1).join(":") + (f.informational ? "(i)" : "") + "/" + f.confidence)) + "\n"); };
it("x", () => {
  show("slowdrift", monthly(["110"], { startMonth: 9 })[0], monthly(["100","101","102","103","104","105","106","107"]).slice(0,8).map((x,i)=>({...x, date:`2025-${String(i+1).padStart(2,"0")}-01`})));
  const base = monthly(["100","100","100","100","100","100","100","100"], {year:2025});
  show("cusum-ish", monthly(["108"], { startMonth: 9, year: 2025 })[0], monthly(["100","100","101","104","106","107","108","108"], {year:2025}));
  show("mad", monthly(["400"], { startMonth: 7 })[0], monthly(["100","110","95","105","98","102"]), {...vendor, billing:"variable"});
  show("holt", monthly(["500"], { startMonth: 7 })[0], monthly(["300","310","305","290","300","308"]), {...vendor, billing:"variable"});
  show("novel2", invoice({ date: "2026-07-01", lines: [line("Zxqv surcharge quorum", "1", "100")] }), monthly(["100", "100", "100", "100", "100", "100"]));
  show("cross", invoice({ date: "2026-07-01", vendorName: "Other BV", vendorId: "o", lines: [line("Plan", "1", "100")] }), []);
  show("rounding", invoice({ lines: [line("A","1","10.00"),line("B","1","20.00"),line("C","1","30.00")]}), []);
});
