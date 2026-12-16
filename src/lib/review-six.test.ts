import { describe, expect, it } from "vitest";
import { descriptorMatchesVendor, entityNames, stripDescriptor, vendorAliasKeys } from "./audit/descriptor";
import { normalizeVendor } from "./audit/normalize";
import { adjustmentChecks, auditEpisode, auditEstimate, crossBillDuplicates, eobWriteOffs, gfeThreshold, groupEpisodes, reconcileEpisodeEob, runMedicalAudit, type Eob, type EpisodeBill, type ProviderBill, type ProviderLine } from "./medical-audit";
import { findDuplicatePayments, type BankTx } from "./payments/match";
import { reconcile } from "./quant/reconcile";
import { staleAndVagueChecks } from "./recon/stale";
import { buildShortPay } from "./short-pay";
import type { Invoice, InvoiceLineItem } from "./types";

const line = (o: Partial<ProviderLine> & { id: string }): ProviderLine => ({ description: "Service", units: 1, amountMinor: 10000, ...o });
const bill = (lines: ProviderLine[], o: Partial<ProviderBill> = {}): ProviderBill => ({ currency: "USD", lines, ...o });
const eb = (id: string, provider: string, lines: ProviderLine[], o: Partial<ProviderBill> = {}, eob?: Eob): EpisodeBill => ({ id, provider, bill: bill(lines, o), eob });

describe("1. episode-of-care grouping", () => {
  const hospital = eb("h", "St Mary Hospital", [line({ id: "h1", code: "99284", serviceDate: "2026-11-02", amountMinor: 250000 })], { patientBalanceMinor: 50000 });
  const surgeon = eb("s", "Dr Lee MD", [line({ id: "s1", code: "27447", serviceDate: "2026-11-03", amountMinor: 400000 })], { patientBalanceMinor: 80000, admitDate: "2026-11-02", dischargeDate: "2026-11-04" });
  const lab = eb("l", "Metro Laboratory", [line({ id: "l1", code: "85025", serviceDate: "2026-11-04", amountMinor: 3000 })], { patientBalanceMinor: 1500 });
  const other = eb("o", "Eye Associates", [line({ id: "o1", code: "92014", serviceDate: "2026-08-10", amountMinor: 20000 })]);

  it("chains bills that share a service date, through a stay's days, into one visit", () => {
    const eps = groupEpisodes([hospital, surgeon, lab, other]);
    expect(eps).toHaveLength(2);
    const big = eps.find((e) => e.bills.length === 3)!;
    expect(big.dates).toEqual(["2026-11-02", "2026-11-03", "2026-11-04"]);
    expect(big.billedMinor).toBe(250000 + 400000 + 3000);
    expect(big.patientBalanceMinor).toBe(131500);
    expect(big.bills.map((b) => b.role).sort()).toEqual(["facility", "lab", "physician"]);
    expect(eps[0].dates[0]).toBe("2026-08-10"); // oldest episode first
  });
  it("keeps other currencies and undated bills apart", () => {
    const eur = { ...hospital, id: "e", bill: { ...hospital.bill, currency: "EUR" } };
    const undated = eb("u", "Mystery Clinic", [line({ id: "u1" })]);
    expect(groupEpisodes([hospital, eur, undated])).toHaveLength(3);
  });
  it("flags the same code on two providers' bills the same day, unless a 26/TC modifier explains it", () => {
    const a = eb("a", "City Hospital", [line({ id: "a1", code: "71046", serviceDate: "2026-11-02", amountMinor: 18000 })]);
    const b = eb("b", "Radiology Associates", [line({ id: "b1", code: "71046", serviceDate: "2026-11-02", amountMinor: 18000 })]);
    const [ep] = groupEpisodes([a, b]);
    const f = crossBillDuplicates(ep);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ kind: "cross_bill_duplicate", amountMinor: 18000, lineIds: ["b1"] });
    const split = eb("c", "Radiology Associates", [line({ id: "c1", code: "71046", modifiers: ["26"], serviceDate: "2026-11-02", amountMinor: 6000 })]);
    expect(crossBillDuplicates(groupEpisodes([a, split])[0])).toEqual([]);
  });
  it("reconciles one EOB across several bills, per bill and in total, and lists EOB lines no bill carries", () => {
    const [ep] = groupEpisodes([hospital, surgeon, lab]);
    const eob: Eob = { lines: [
      { id: "e1", label: "ER visit", code: "99284", serviceDate: "2026-11-02", billedMinor: 250000, allowedMinor: 100000, insurerPaidMinor: 70000, patientRespMinor: 30000 },
      { id: "e2", label: "Knee", code: "27447", serviceDate: "2026-11-03", billedMinor: 400000, allowedMinor: 200000, insurerPaidMinor: 140000, patientRespMinor: 60000 },
      { id: "e3", label: "Unbilled", code: "36415", serviceDate: "2026-11-04", billedMinor: 1000, allowedMinor: 500, insurerPaidMinor: 0, patientRespMinor: 500 },
    ] };
    const f = reconcileEpisodeEob(ep, eob);
    const ids = f.map((x) => x.id);
    expect(f.filter((x) => x.kind === "episode_balance_excess").map((x) => x.amountMinor).sort((a, b) => a - b)).toEqual([20000, 20000]); // hospital 500−300, surgeon 800−600
    expect(f.find((x) => x.kind === "eob_inconsistent")!.proof[0]).toContain("Unbilled");
    expect(ids.some((i) => i.startsWith("episode-loose"))).toBe(true);
    expect(auditEpisode(ep, eob).length).toBe(f.length);
  });
  it("catches an over-ask in total when no single bill can be blamed", () => {
    const [ep] = groupEpisodes([eb("x", "A Hospital", [line({ id: "x1", code: "99284", serviceDate: "2026-11-02" })], { patientBalanceMinor: 5000 }), eb("y", "B Physician MD", [line({ id: "y1", code: "93000", serviceDate: "2026-11-02" })], { patientBalanceMinor: 5000 })]);
    const eob: Eob = { lines: [{ id: "e1", label: "a", billedMinor: 1, allowedMinor: 1, insurerPaidMinor: 0, patientRespMinor: 6000 }] };
    const f = reconcileEpisodeEob(ep, eob);
    expect(f.some((x) => x.id.startsWith("episode-loose"))).toBe(true); // uncoded EOB line → shown, no total claimed on shaky ground
    const coded: Eob = { lines: [{ id: "e1", label: "a", code: "99284", billedMinor: 1, allowedMinor: 1, insurerPaidMinor: 0, patientRespMinor: 5000 }, { id: "e2", label: "b", code: "93000", billedMinor: 1, allowedMinor: 1, insurerPaidMinor: 0, patientRespMinor: 4000 }] };
    expect(reconcileEpisodeEob(ep, coded).map((x) => x.amountMinor)).toEqual([1000]);
  });
});

describe("2. good faith estimate / quote auditor", () => {
  const est = { id: "g1", label: "Knee MRI GFE", currency: "USD", lines: [{ code: "73721", description: "MRI", amountMinor: 120000 }, { code: "99213", description: "Visit", amountMinor: 15000 }] };
  it("claims the whole overrun once it reaches the $400 threshold", () => {
    const f = auditEstimate(est, bill([line({ id: "a", code: "73721", amountMinor: 160000 }), line({ id: "b", code: "99213", amountMinor: 15000 }), line({ id: "c", code: "36415", amountMinor: 1000 })]));
    const total = f.find((x) => x.id.startsWith("estimate-total"))!;
    expect(total.amountMinor).toBe(41000); // 176000 − 135000
    expect(total.proof.join(" ")).toContain("reaches the formal dispute threshold");
    expect(f.find((x) => x.kind === "estimate_unlisted")).toMatchObject({ amountMinor: 0, lineIds: ["c"] });
    expect(f.find((x) => x.id.includes("estimate-line"))).toMatchObject({ amountMinor: 0 });
    expect(f.reduce((a, x) => a + x.amountMinor, 0)).toBe(total.amountMinor); // nothing counted twice
  });
  it("shows an under-threshold overrun at zero, and exactly at the threshold counts", () => {
    const under = auditEstimate(est, bill([line({ id: "a", code: "73721", amountMinor: 120000 + 39999 }), line({ id: "b", code: "99213", amountMinor: 15000 })]));
    expect(under[0].amountMinor).toBe(0);
    expect(under[0].title).toContain("under the");
    const at = auditEstimate(est, bill([line({ id: "a", code: "73721", amountMinor: 160000 }), line({ id: "b", code: "99213", amountMinor: 15000 })]));
    expect(at.find((x) => x.id.startsWith("estimate-total"))!.amountMinor).toBe(40000);
  });
  it("is silent at or under the estimate, and for other currencies", () => {
    expect(auditEstimate(est, bill([line({ id: "a", code: "73721", amountMinor: 100000 })]))).toEqual([]);
    expect(auditEstimate(est, { ...bill([line({ id: "a", amountMinor: 999999 })]), currency: "EUR" })).toEqual([]);
  });
  it("treats a vendor quote (non-medical) with no threshold, using a stated total", () => {
    const f = auditEstimate({ id: "q", label: "Roof quote", currency: "EUR", totalMinor: 500000 }, { currency: "EUR", lines: [line({ id: "r", amountMinor: 500150 })] }, { medical: false });
    expect(f[0].amountMinor).toBe(150);
    expect(gfeThreshold("EUR")).toBe(0);
    expect(gfeThreshold("USD")).toBe(40000);
  });
  it("feeds runMedicalAudit and counts once with the statement-level figures", () => {
    const r = runMedicalAudit(bill([line({ id: "a", code: "73721", amountMinor: 200000 })]), undefined, [], est);
    expect(r.statementMinor).toBe(200000 - 135000);
  });
});

describe("3. multi-adjustment EOB summation", () => {
  const eob: Eob = {
    lines: [{ id: "e1", label: "MRI", code: "73721", billedMinor: 100000, allowedMinor: 55000, insurerPaidMinor: 40000, patientRespMinor: 15000 }],
    adjustments: [{ id: "a1", code: "73721", amountMinor: 30000, reason: "network discount" }, { id: "a2", code: "73721", amountMinor: 15000, reason: "multiple procedure" }],
  };
  it("adds split adjustment lines per code", () => {
    expect(eobWriteOffs(eob)).toMatchObject([{ code: "73721", expectedMinor: 45000, parts: [30000, 15000], basis: "adjustments" }]);
  });
  it("falls back to billed − allowed, adding repeated EOB lines for one code", () => {
    const w = eobWriteOffs({ lines: [
      { id: "1", label: "a", code: "99213", billedMinor: 10000, allowedMinor: 6000, insurerPaidMinor: 0, patientRespMinor: 6000 },
      { id: "2", label: "b", code: "99213", billedMinor: 10000, allowedMinor: 7000, insurerPaidMinor: 0, patientRespMinor: 7000 }] });
    expect(w[0].expectedMinor).toBe(7000);
  });
  it("catches a provider that posted only the first adjustment", () => {
    const f = adjustmentChecks(bill([line({ id: "l", code: "73721", amountMinor: 100000 })], { adjustmentLines: [{ id: "p1", code: "73721", amountMinor: 30000 }] }), eob);
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ kind: "partial_writeoff", amountMinor: 15000 });
    expect(f[0].proof.join("|")).toContain("300.00 USD + 150.00 USD = 450.00 USD");
  });
  it("is silent when postings add up, even when posted in different splits", () => {
    expect(adjustmentChecks(bill([line({ id: "l", code: "73721" })], { adjustmentLines: [{ id: "p1", code: "73721", amountMinor: 20000 }, { id: "p2", code: "73721", amountMinor: 25000 }] }), eob)).toEqual([]);
  });
  it("checks the single credited total when postings are not itemised, and runs inside runMedicalAudit", () => {
    const b = bill([line({ id: "l", code: "73721", amountMinor: 100000 })], { adjustmentsCreditedMinor: 30000 });
    expect(adjustmentChecks(b, eob)[0].amountMinor).toBe(15000);
    expect(runMedicalAudit(b, eob).findings.some((x) => x.kind === "partial_writeoff")).toBe(true);
    expect(adjustmentChecks(bill([line({ id: "l" })]), eob)).toEqual([]); // nothing known about postings: no claim
  });
});

describe("4. stale-service, expired-PO and vague lump-sum detector", () => {
  const li = (id: string, description: string, quantity: string, unitPrice: string, total: string): InvoiceLineItem => ({ id, description, quantity, unitPrice, total, kind: "item" });
  const inv = (o: Partial<Invoice>, lines: InvoiceLineItem[]): Invoice => ({ id: "i1", vendorId: "v1", vendorName: "Acme", number: "INV-1", date: "2026-12-01", dueDate: "2026-12-31", currency: "USD", lineItems: lines, subtotal: "0", discounts: "0", fees: "0", taxAmount: "0", total: "0", paymentStatus: "unpaid", source: "upload", createdAt: 1, ...o }) as Invoice;
  it("flags service that ended more than 90 days before the bill, not a recent one", () => {
    const old = staleAndVagueChecks(inv({}, [li("a", "Install work 2026-06-01 to 2026-06-30", "1", "500.00", "500.00")]));
    expect(old.map((f) => f.kind)).toContain("stale_service");
    expect(old.find((f) => f.kind === "stale_service")!.actual).toBe("154 days");
    expect(staleAndVagueChecks(inv({}, [li("a", "Install work 2026-11-01 to 2026-11-20", "1", "500.00", "500.00")]))).toEqual([]);
    expect(staleAndVagueChecks(inv({}, [li("a", "Hosting June 2026", "1", "500.00", "500.00")])).some((f) => f.kind === "stale_service")).toBe(true);
    expect(staleAndVagueChecks(inv({}, [li("a", "Hosting", "1", "500.00", "500.00")]), { staleDays: 30 })).toEqual([]); // no date stated: nothing to compare
  });
  it("flags a bill on a closed, expired or prior-year PO", () => {
    const l = [li("a", "Parts PO 4471", "2", "50.00", "100.00")];
    const hit = (po: object) => staleAndVagueChecks(inv({}, l), { pos: [{ number: "4471", ...po }] }).filter((f) => f.kind === "expired_po");
    expect(hit({ validTo: "2026-09-30" })).toHaveLength(1);
    expect(hit({ closedOn: "2026-11-01" })).toHaveLength(1);
    expect(hit({ fiscalYear: 2025 })).toHaveLength(1);
    expect(hit({ validTo: "2026-12-31", fiscalYear: 2026 })).toHaveLength(0);
    expect(hit({ validTo: "2026-09-30", vendorId: "other" })).toHaveLength(0);
    expect(staleAndVagueChecks(inv({}, [li("a", "Parts", "2", "50.00", "100.00")]), { pos: [{ number: "4471", validTo: "2026-01-01" }], poByInvoice: { i1: "4471" } }).some((f) => f.kind === "expired_po")).toBe(true);
  });
  it("flags unitemised consulting and retainer lines but not itemised or small ones", () => {
    const v = (d: string, q: string, u: string, t: string) => staleAndVagueChecks(inv({}, [li("a", d, q, u, t)])).filter((f) => f.kind === "vague_lump_sum");
    expect(v("Consulting services", "1", "4500.00", "4500.00")).toHaveLength(1);
    expect(v("Monthly retainer", "1", "2000.00", "2000.00")).toHaveLength(1);
    expect(v("Consulting 12.5 hrs @ 120.00 on 2026-11-10", "12.5", "120.00", "1500.00")).toHaveLength(0);
    expect(v("Retainer for November 2026, fixed fee per month", "1", "2000.00", "2000.00")).toHaveLength(0);
    expect(v("Consulting services", "1", "40.00", "40.00")).toHaveLength(0);
  });
  it("ignores credit notes", () => {
    expect(staleAndVagueChecks(inv({ isCredit: true }, [li("a", "Consulting services", "1", "4500.00", "4500.00")]))).toEqual([]);
  });
});

describe("5. short-pay remittance and offset", () => {
  const next = { id: "n1", number: "INV-200", currency: "USD", total: "1200.00", vendorName: "Acme", isCredit: false };
  it("computes net paid in integer minor units with the itemised equation", () => {
    const r = buildShortPay(next, [{ ref: "DISP-17", amount: "350.25", description: "double-billed hosting" }], { paidOn: "2026-12-16", payer: "Me Ltd" });
    if ("error" in r) throw new Error(r.error);
    expect(r).toMatchObject({ invoiceTotal: "120000", creditTotal: "35025", netPaid: "84975", creditLeft: "0" });
    expect(r.equation).toBe("1200.00 USD (invoice INV-200) − 350.25 USD (credit ref DISP-17) = 849.75 USD net paid");
    expect(r.remittance).toContain("Less disputed credit DISP-17 (double-billed hosting): −350.25 USD");
    expect(r.remittance).toContain("Net paid: 849.75 USD");
  });
  it("adds several credits exactly, with no float drift", () => {
    const r = buildShortPay({ ...next, total: "0.30" }, [{ ref: "A", amount: "0.10" }, { ref: "B", amount: "0.20" }]);
    if ("error" in r) throw new Error(r.error);
    expect(r.netPaid).toBe("0");
    expect(r.remittance).toContain("fully offset");
  });
  it("never pays below zero, and reports the unused credit", () => {
    const r = buildShortPay(next, [{ ref: "A", amount: "1000.00" }, { ref: "B", amount: "500.00" }]);
    if ("error" in r) throw new Error(r.error);
    expect(r.netPaid).toBe("0");
    expect(r.creditLeft).toBe("30000");
    expect(r.credits.map((c) => c.used)).toEqual(["1000.00", "200.00"]);
    expect(r.remittance).toContain("remains open");
  });
  it("respects zero-decimal currencies", () => {
    const r = buildShortPay({ ...next, currency: "JPY", total: "10000" }, [{ ref: "A", amount: "2500" }]);
    if ("error" in r) throw new Error(r.error);
    expect(r.netPaid).toBe("7500");
    expect(r.equation).toContain("7500 JPY net paid");
  });
  it("rejects a credit note, an empty reference, a repeated reference and a zero credit", () => {
    expect(buildShortPay({ ...next, isCredit: true }, [{ ref: "A", amount: "1" }])).toHaveProperty("error");
    expect(buildShortPay(next, [{ ref: " ", amount: "1" }])).toHaveProperty("error");
    expect(buildShortPay(next, [{ ref: "A", amount: "1" }, { ref: "a", amount: "2" }])).toHaveProperty("error");
    expect(buildShortPay(next, [{ ref: "A", amount: "0" }])).toHaveProperty("error");
  });
});

describe("6. payment-descriptor normalisation", () => {
  it("strips processor prefixes and reference noise", () => {
    expect(stripDescriptor("SQ *BLUE BOTTLE COFFEE")).toBe("BLUE BOTTLE COFFEE");
    expect(stripDescriptor("PAYPAL *ACMEHOSTING 402-935-7733")).toBe("ACMEHOSTING");
    expect(stripDescriptor("STRIPE*ACME SAAS")).toBe("ACME SAAS");
    expect(stripDescriptor("SQ *TST* JOES DINER #1234")).toBe("JOES DINER");
    expect(stripDescriptor("PAYPAL - Acme")).toBe("Acme");
    expect(stripDescriptor("Square Dance Ltd")).toBe("Square Dance Ltd"); // a real name, no star
    expect(stripDescriptor("12345")).toBe("12345"); // never empty
  });
  it("normalizeVendor ignores a leading processor prefix", () => {
    expect(normalizeVendor("SQ *Blue Bottle")).toBe(normalizeVendor("Blue Bottle"));
    expect(normalizeVendor("Square Inc")).toBe("square");
  });
  it("reads legal entity and DBA as two names of one vendor", () => {
    expect(entityNames("Acme Holdings LLC DBA Acme Coffee")).toEqual(["Acme Holdings LLC", "Acme Coffee"]);
    expect(vendorAliasKeys("Acme Holdings LLC d/b/a Acme Coffee")).toEqual(["acme holdings", "acme coffee"]);
    expect(descriptorMatchesVendor("SQ *ACME COFFEE 0042", "Acme Holdings LLC DBA Acme Coffee")).toBe(true);
    expect(descriptorMatchesVendor("ACME HOLDINGS PAYMENT", "Acme Holdings LLC DBA Acme Coffee")).toBe(true);
    expect(descriptorMatchesVendor("ACMECO PAYMENT", "Acme Holdings LLC DBA Acme")).toBe(false);
  });
  const inv = (o: Partial<Invoice>): Invoice => ({ id: "i1", vendorId: "v1", vendorName: "Blue Bottle Coffee Inc", number: "INV-1", date: "2026-11-01", dueDate: "2026-11-30", currency: "USD", lineItems: [], subtotal: "0", discounts: "0", fees: "0", taxAmount: "0", total: "42.00", paymentStatus: "unpaid", source: "upload", createdAt: 1, ...o }) as Invoice;
  it("matches a prefixed card descriptor to the bill when finding double payments", () => {
    const tx = (line: number, date: string, description: string): BankTx => ({ date, description, amount: "42.00", line });
    const hits = findDuplicatePayments([tx(1, "2026-11-02", "SQ *BLUE BOTTLE COFFEE"), tx(2, "2026-11-03", "SQ *BLUE BOTTLE COFFEE")], [inv({})]);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0].vendorName).toBe("Blue Bottle Coffee Inc");
  });
  it("matches a DBA descriptor to the legal vendor when reconciling bank debits", () => {
    const b = inv({ vendorName: "Acme Holdings LLC DBA Zephyr Hosting", number: "ZH-4821", total: "99.00" });
    const r = reconcile([{ date: "2026-11-05", description: "PAYPAL *ZEPHYR HOSTING ZH-4821", amount: "198.00", line: 1 }], [b]);
    expect(r.map((x) => x.kind)).toContain("overdebit");
  });
});

describe("entry parsers for the new inputs", () => {
  it("reads an estimate as a total or as rows", async () => {
    const { parseEstimate, parseEobAdjustments, parsePostedAdjustments } = await import("./medical-audit/entry");
    expect(parseEstimate("1500.00", "USD")).toMatchObject({ totalMinor: 150000 });
    expect(parseEstimate("73721,1200.00,MRI\n99213,150.50,Visit", "USD")!.lines).toEqual([{ code: "73721", amountMinor: 120000, description: "MRI" }, { code: "99213", amountMinor: 15050, description: "Visit" }]);
    expect(parseEstimate("", "USD")).toBeNull();
    expect(parseEstimate("words,only", "USD")).toBeNull();
    expect(parseEobAdjustments("73721,2026-11-02,300.00,network\n73721,2026-11-02,150.00,multi", "USD").map((a) => a.amountMinor)).toEqual([30000, 15000]);
    expect(parsePostedAdjustments("73721,,-300.00,adj", "USD")[0]).toMatchObject({ code: "73721", amountMinor: 30000, serviceDate: undefined });
  });
});
