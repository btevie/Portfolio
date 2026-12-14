import { describe, expect, it } from "vitest";
import { contractPatch, earlyTerminationCents, monthsRemaining, priceHikeExit, scanContract } from "./contractScanner";
import { auditVat, buildVatCorrectionRequest, vatIdCountry } from "./vatAuditor";
import { duplicateAcrossVendors, seatFindings, seatHistories } from "./seatHunter";
import { benchmark, BUILTIN_CARDS, cardFor, exportCards, parseCards, pushbackLines } from "./rateCards";
import { dossierLines, milestonesFor, recordMilestone, verifyContent, verifyTimeline, type TimelineEntry } from "./evidenceTimeline";
import { sha256Canonical } from "../tamper-log";
import { buildRailLetter } from "../escalation-rails";
import { buildNegotiationPlaybook } from "../negotiation-intel";
import { contractCountdowns } from "../contract-end";
import type { Invoice, InvoiceLineItem, Vendor } from "../types";

const li = (id: string, description: string, quantity: string, unitPrice: string, o: Partial<InvoiceLineItem> = {}): InvoiceLineItem => ({ id, description, quantity, unitPrice, total: (Number(quantity) * Number(unitPrice)).toFixed(2), kind: "item", ...o });
const bill = (id: string, vendorId: string, date: string, lines: InvoiceLineItem[], o: Partial<Invoice> = {}): Invoice => {
  const net = lines.reduce((a, l) => a + Number(l.total), 0);
  return { id, vendorId, vendorName: vendorId, number: `N-${id}`, date, dueDate: date, currency: "EUR", lineItems: lines, subtotal: net.toFixed(2), discounts: "0.00", fees: "0.00", taxAmount: "0.00", total: net.toFixed(2), paymentStatus: "paid", source: "upload", createdAt: 1, ...o };
};

const CONTRACT = `Subscription Agreement. Initial term: 24 months starting 2025-04-01. The agreement renews automatically for successive periods of 12 months unless either party gives 3 months written notice before the end date 2027-04-01. Notice must be sent by registered mail.
In case of early termination the customer pays 50% of the remaining fees. The Supplier reserves the right to change its prices at any time upon 30 days written notice. In that case the customer may terminate the agreement without penalty within 30 days of the notice.`;

describe("contract clause scanner", () => {
  const s = scanContract(CONTRACT);
  it("reads lock-in, auto-renewal and notice windows", () => {
    expect(s.lockInMonths?.value).toBe(24);
    expect(s.autoRenew?.value.termMonths).toBe(12);
    expect(s.renewalDate).toBe("2027-04-01");
    expect(s.notice?.value.months).toBe(3);
    expect(s.cancelBy).toBe("2027-01-01"); // exact calendar months, not 90 days
    expect(s.strictNoticeMethod?.value).toMatch(/registered mail/i);
  });
  it("reads the early-termination formula and prices it to the cent", () => {
    expect(s.earlyTermination?.value).toEqual({ kind: "percent_remaining", pct: "50" });
    expect(earlyTerminationCents(s.earlyTermination!.value, 4999, 7)).toBe(17497); // 49.99 × 7 × 50% = 174.965 → 174.97
    expect(earlyTerminationCents({ kind: "flat", amountCents: 15000 }, null, 3)).toBe(15000);
    expect(earlyTerminationCents({ kind: "remaining_fees" }, null, 3)).toBeNull();
    expect(earlyTerminationCents({ kind: "months_of_fees", months: 3 }, 1000, 2)).toBe(2000);
    expect(monthsRemaining("2026-12-06", "2027-04-01")).toBe(4);
    expect(monthsRemaining("2027-04-01", "2026-12-06")).toBe(0);
  });
  it("flags a one-sided price clause and its exit", () => {
    expect(s.priceHike?.value).toEqual({ kind: "unilateral", noticeDays: 30, exitRight: true, exitWindowDays: 30 });
    expect(priceHikeExit(s, { announcedOn: "2026-12-01", effectiveOn: "2027-01-15" })).toMatchObject({ contractual: true, exerciseBy: "2026-12-31" });
    expect(s.gotchas.map((g) => g.id)).toEqual(expect.arrayContaining(["auto-renew", "lock-in", "notice-method", "etf", "unilateral-hike"]));
  });
  it("warns when there is no exit, and treats a capped rise as a dispute not an exit", () => {
    const none = scanContract("The supplier may adjust its fees at its sole discretion with 14 days notice.");
    expect(none.priceHike?.value).toMatchObject({ kind: "unilateral", exitRight: false, noticeDays: 14 });
    expect(none.gotchas.find((g) => g.id === "unilateral-hike")?.severity).toBe("high");
    expect(priceHikeExit(none, { announcedOn: "2026-12-01", effectiveOn: "2026-12-10" })?.message).toMatch(/less notice than it promised/);
    const capped = scanContract("Prices may be increased by the supplier, maximum 5% per year.");
    expect(capped.priceHike?.value.kind).toBe("capped");
    expect(priceHikeExit(capped, { announcedOn: "2026-12-01", effectiveOn: "2027-01-01" })?.contractual).toBe(false);
  });
  it("reads Dutch terms", () => {
    const nl = scanContract("Het contract wordt stilzwijgend verlengd voor telkens 12 maanden. Opzegtermijn 1 maand voor 01-04-2027. Bij tussentijdse opzegging betaalt u de resterende maanden. De leverancier behoudt zich het recht voor de tarieven te wijzigen.");
    expect(nl.autoRenew?.value.termMonths).toBe(12);
    expect(nl.renewalDate).toBe("2027-04-01");
    expect(nl.cancelBy).toBe("2027-03-01");
    expect(nl.earlyTermination?.value.kind).toBe("remaining_fees");
    expect(nl.priceHike?.value.kind).toBe("unilateral");
  });
  it("finds nothing in plain text", () => {
    expect(scanContract("Thanks for your order.").gotchas).toEqual([]);
    expect(scanContract("")).toEqual({ gotchas: [], notFound: [], conflicts: [] });
  });
  it("syncs the cancel-by date into the Renewal Airlock", () => {
    const patch = contractPatch(s);
    expect(patch).toEqual({ renewalDate: "2027-04-01", noticeDays: 90 });
    const v: Vendor = { id: "v", name: "V", category: "Software", billing: "fixed", monitoring: { enabled: true, notify: true }, contract: patch };
    const c = contractCountdowns([v], Date.parse("2026-12-06T00:00:00Z"), 200)[0];
    expect(c).toMatchObject({ end: "2027-04-01", noticeDays: 90, cancelBy: "2027-01-01" });
  });
});

describe("cross-border VAT and reverse charge", () => {
  const ctx = { supplierCountry: "DE", buyerCountry: "NL", buyerVatId: "NL123456789B01" };
  const sale = (o: Partial<Invoice> = {}, lines = [li("1", "Consulting services", "10", "100.00", { taxRate: "19" })]) => bill("a", "v", "2026-11-01", lines, { taxAmount: "190.00", total: "1190.00", taxRate: "19", ...o });
  it("checks VAT ID format only, never claims registration", () => {
    expect(vatIdCountry("nl 1234.56.789 B01")).toBe("NL");
    expect(vatIdCountry("NL12345")).toBeNull();
    expect(vatIdCountry("DE123456789")).toBe("DE");
  });
  it("flags VAT on a cross-border business sale to the cent", () => {
    const f = auditVat(sale(), ctx);
    expect(f.map((x) => [x.code, x.atRiskCents])).toEqual([["reverse-charge-missing", 19000]]);
    expect(auditVat(sale({ lineItems: [li("1", "Consulting services reverse charge", "10", "100.00", { taxRate: "19" })] }), ctx)).toEqual([]);
    expect(auditVat(sale({ taxAmount: "0.00", total: "1000.00", lineItems: [li("1", "Consulting", "10", "100.00", { taxRate: "0" })] }), ctx)).toEqual([]);
  });
  it("does not claim reverse charge without a valid ID, in the same country, or with a malformed ID", () => {
    expect(auditVat(sale(), { supplierCountry: "DE" }).map((x) => x.code)).toEqual([]);
    expect(auditVat(sale(), { ...ctx, buyerCountry: "DE", buyerVatId: "DE123456789" }).map((x) => x.code)).toEqual([]);
    expect(auditVat(sale(), { ...ctx, buyerVatId: "NL999" }).map((x) => x.code)).toEqual(["vat-id-format"]);
    expect(auditVat(sale(), { ...ctx, buyerVatId: "DE123456789" }).map((x) => x.code)).toEqual([]); // the ID is not from the buyer's own country
  });
  it("flags unusual rates as questions and VAT on non-taxable charges as money", () => {
    const f = auditVat(bill("b", "v", "2026-11-01", [li("1", "Hosting", "1", "100.00", { taxRate: "21" }), li("2", "Refundable deposit", "1", "200.00", { taxRate: "19" })], { taxAmount: "59.00", total: "359.00" }), { supplierCountry: "DE" });
    expect(f.map((x) => [x.code, x.atRiskCents])).toEqual([["vat-on-non-taxable", 3800], ["rate-unusual", 0]]);
  });
  it("splits VAT-inclusive prices exactly", () => {
    const inc = bill("c", "v", "2026-11-01", [li("1", "Deposit", "1", "119.00", { taxRate: "19" })], { taxAmount: "19.00", total: "119.00" });
    expect(auditVat(inc, { supplierCountry: "DE" })[0].atRiskCents).toBe(1900);
  });
  it("writes a corrected-invoice and VAT credit-note request", () => {
    const inv = sale();
    const r = buildVatCorrectionRequest(inv, auditVat(inv, ctx), { sender: "A. Buyer", buyerVatId: ctx.buyerVatId, buyerCountry: "NL", supplierCountry: "DE" });
    if ("error" in r) throw new Error(r.error);
    expect(r.creditCents).toBe(19000);
    expect(r.subject).toContain("N-a");
    expect(r.body).toContain("credit note for the VAT of €190.00");
    expect(r.body).toContain("NL123456789B01");
    expect(r.body).toContain("reverse charge");
    expect(buildVatCorrectionRequest(inv, [], { sender: "", supplierCountry: "DE" })).toEqual({ error: "No VAT amount to correct on this bill." });
  });
});

describe("seat waste and duplicate accounts", () => {
  const month = (m: number, seats: number, unit: string, o: Partial<Invoice> = {}) => bill(`s${m}`, "saas", `2026-${String(m).padStart(2, "0")}-01`, [li("1", "Team plan seats", String(seats), unit)], o);
  it("tracks seats per vendor across bills", () => {
    const h = seatHistories([month(1, 10, "12.00"), month(2, 10, "12.00"), month(3, 12, "12.00"), bill("x", "other", "2026-01-01", [li("1", "Coffee", "1", "5.00")])]);
    expect(h).toHaveLength(1);
    expect(h[0].points.map((p) => [p.seats, p.unitCents])).toEqual([[10, 1200], [10, 1200], [12, 1200]]);
  });
  it("flags stagnant, idle and ratcheting seats with exact yearly waste", () => {
    const bills = [1, 2, 3, 4, 5].map((m) => month(m, 20, "10.00"));
    const f = seatFindings(seatHistories(bills)[0], 14);
    expect(f.map((x) => x.code)).toEqual(["stagnant", "idle-seats"]);
    expect(f[1].yearlyCents).toBe(6 * 1000 * 12); // 6 idle × 10.00 × 12 bills a year
    expect(seatFindings(seatHistories(bills)[0]).map((x) => x.code)).toEqual(["stagnant"]);
    const up = [month(1, 5, "10.00"), month(2, 8, "10.00"), month(3, 11, "10.00")];
    expect(seatFindings(seatHistories(up)[0]).map((x) => x.code)).toEqual(["ratchet"]);
    const down = [month(1, 5, "10.00"), month(2, 8, "10.00"), month(3, 6, "10.00"), month(4, 9, "10.00")];
    expect(seatFindings(seatHistories(down)[0]).map((x) => x.code)).toEqual([]);
  });
  it("flags a price-per-seat rise with an unchanged count", () => {
    const f = seatFindings(seatHistories([month(1, 10, "10.00"), month(2, 10, "10.00"), month(3, 10, "11.00")])[0]);
    expect(f.map((x) => [x.code, x.yearlyCents])).toEqual([["unit-creep", 100 * 10 * 12]]);
  });
  it("catches the same plan billed under two account ids or two payment methods", () => {
    const a = bill("d1", "saas", "2026-11-01", [li("1", "Team plan seats account id: ACME-001", "5", "10.00")]);
    const b = bill("d2", "saas", "2026-11-10", [li("1", "Team plan seats account id: ACME-002", "5", "10.00")]);
    expect(seatFindings(seatHistories([a, b])[0]).map((x) => [x.code, x.yearlyCents])).toEqual([["duplicate-account", 5000 * 12]]);
    const c = bill("e1", "saas", "2026-11-01", [li("1", "Team plan seats", "5", "10.00")], { payDetails: { method: "card", accountSuffix: "1111" } });
    const d = bill("e2", "saas", "2026-11-12", [li("1", "Team plan seats", "5", "10.00")], { payDetails: { method: "direct_debit", accountSuffix: "9876" } });
    expect(seatFindings(seatHistories([c, d])[0]).map((x) => x.code)).toEqual(["duplicate-payment"]);
    const e = bill("f1", "saas", "2026-10-01", [li("1", "Team plan seats account id: ACME-001", "5", "10.00")]);
    expect(seatFindings(seatHistories([e, a])[0]).map((x) => x.code)).toEqual([]); // a month apart is just the next bill
  });
  it("finds one product billed under two vendor records in the same month", () => {
    const x = bill("g1", "vendorA", "2026-11-03", [li("1", "Premium analytics plan", "1", "49.00")], { vendorName: "Alpha Ltd" });
    const y = bill("g2", "vendorB", "2026-11-20", [li("1", "Premium analytics plan", "1", "49.00")], { vendorName: "Alpha Limited" });
    expect(duplicateAcrossVendors([x, y])).toEqual([{ vendorA: "Alpha Ltd", vendorB: "Alpha Limited", description: "Premium analytics plan", dates: ["2026-11-03", "2026-11-20"], amountCents: 4900 }]);
    expect(duplicateAcrossVendors([x, { ...y, vendorId: "vendorA" }])).toEqual([]);
  });
});

describe("rate cards", () => {
  it("picks your card for the vendor, then your category card, then the built-in", () => {
    const mine = parseCards(JSON.stringify([{ id: "u1", vendor: "Acme B.V.", discountMinPct: "12", discountMaxPct: "18" }, { id: "u2", category: "Software", discountMinPct: "7", discountMaxPct: "9" }])).cards;
    expect(cardFor("ACME", "Software", mine)?.id).toBe("u1");
    expect(cardFor("Other Co", "Software", mine)?.id).toBe("u2");
    expect(cardFor("Other Co", "Telecom", mine)?.id).toBe("b-telecom");
    expect(cardFor("Other Co", "Medical", [])).toBeNull();
  });
  it("turns percentages into exact targets", () => {
    const b = benchmark(BUILTIN_CARDS.find((c) => c.id === "b-telecom")!, 120000, "50.00");
    expect(b).toMatchObject({ savingsLowCents: 12000, savingsHighCents: 30000, targetUnitHigh: "45.00", targetUnitLow: "37.50" });
    const lines = pushbackLines(b, "EUR");
    expect(lines[0]).toBe("Target: 10–25% off, which is €120.00–€300.00 a year on what you pay now.");
    expect(lines.join(" ")).toMatch(/€37\.50–€45\.00 per unit/);
  });
  it("accepts only numbers about vendors: no personal data, no stray fields, no bad ranges", () => {
    const { cards, rejected } = parseCards(JSON.stringify({ cards: [
      { id: "ok", category: "Telecom", discountMinPct: "5", discountMaxPct: "10", noticeDays: 30, disputeContact: "billing team", evil: "x" },
      { id: "iban", category: "Telecom", discountMinPct: "5", discountMaxPct: "10", note: "pay NL91ABNA0417164300" },
      { id: "range", category: "Telecom", discountMinPct: "20", discountMaxPct: "10" },
      { id: "nokey", discountMinPct: "1", discountMaxPct: "2" },
      { id: "html", category: "Telecom", discountMinPct: "1", discountMaxPct: "2", note: "<script>" },
    ] }));
    expect(cards.map((c) => c.id)).toEqual(["ok"]);
    expect(rejected).toBe(4);
    expect(Object.keys(cards[0])).not.toContain("evil");
    expect(parseCards("not json")).toEqual({ cards: [], rejected: 0 });
    const round = parseCards(exportCards(cards)).cards;
    expect(round).toEqual(cards);
    expect(exportCards([...BUILTIN_CARDS, ...cards])).not.toContain("b-telecom");
  });
  it("adds concrete targets to the negotiation playbook", () => {
    const v: Vendor = { id: "t", name: "Telco", category: "Telecom", billing: "fixed", monitoring: { enabled: true, notify: false } };
    const bills = ["2026-01-01", "2026-04-01", "2026-07-01", "2026-10-01"].map((d, i) => bill(`n${i}`, "t", d, [li("1", "Plan", "1", "100.00")]));
    const builtin = buildNegotiationPlaybook(v, bills, "2026-12-06")!;
    expect(builtin.talkingPoints.some((t) => /^Target: 10–25% off, which is €48\.\d\d–€1\d\d\.\d\d a year/.test(t))).toBe(true);
    const mine = buildNegotiationPlaybook(v, bills, "2026-12-06", [], parseCards(JSON.stringify([{ id: "u", vendor: "Telco", discountMinPct: "12", discountMaxPct: "18" }])).cards)!;
    expect(mine.talkingPoints.some((t) => t.startsWith("Target: 12–18% off"))).toBe(true);
    expect(mine.talkingPoints.some((t) => t.startsWith("Target: 10–25%"))).toBe(false);
    const medical = buildNegotiationPlaybook({ ...v, category: "Medical" }, bills, "2026-12-06")!;
    expect(medical.talkingPoints.some((t) => t.startsWith("Target:"))).toBe(false);
  });
});

describe("SHA-256 evidence timeline", () => {
  const build = async () => {
    let log: TimelineEntry[] = [];
    log = await recordMilestone(log, { kind: "dispute_sent", vendorId: "v", invoiceId: "i1", summary: "Emailed billing about the VAT", amountCents: 19000, currency: "EUR", reference: "T-1" }, "2026-12-01T09:00:00.000Z");
    log = await recordMilestone(log, { kind: "vendor_promise", vendorId: "v", invoiceId: "i1", summary: "Agent promised a credit note within 5 days", promisedBy: "2026-12-06" }, "2026-12-02T10:30:00.000Z");
    log = await recordMilestone(log, { kind: "cancellation_logged", vendorId: "w", summary: "Cancelled by chat" }, "2026-12-03T11:00:00.000Z");
    return log;
  };
  it("chains entries with SHA-256 and verifies", async () => {
    const log = await build();
    expect(log.map((e) => e.seq)).toEqual([0, 1, 2]);
    expect(log[0].prev).toBe("0".repeat(64));
    expect(log[1].prev).toBe(log[0].hash);
    expect(log[0].hash).toMatch(/^[0-9a-f]{64}$/);
    expect(await verifyTimeline(log)).toBe(-1);
    expect(await verifyContent(log)).toBe(-1);
  });
  it("is deterministic: same content and time give the same hash", async () => {
    const a = await build(), b = await build();
    expect(a.map((e) => e.hash)).toEqual(b.map((e) => e.hash));
    expect(a[0].event.contentSha256).toBe(await sha256Canonical({ kind: "dispute_sent", vendorId: "v", invoiceId: "i1", summary: "Emailed billing about the VAT", amountCents: 19000, currency: "EUR", reference: "T-1" }));
  });
  it("detects an edited, removed, reordered or re-hashed entry", async () => {
    const log = await build();
    const edited = structuredClone(log); edited[1].event.summary = "Agent promised nothing";
    expect(await verifyTimeline(edited)).toBe(1);
    expect(await verifyTimeline([log[0], log[2]])).toBe(1);
    expect(await verifyTimeline([log[1], log[0], log[2]])).toBe(0);
    const backdated = structuredClone(log); backdated[0].at = "2026-11-01T09:00:00.000Z";
    expect(await verifyTimeline(backdated)).toBe(0);
    // Someone rewrites the text AND recomputes the whole chain: the content hash still gives it away.
    const forged = structuredClone(log); forged[1].event.summary = "Agent promised nothing";
    const { appendEntry } = await import("../tamper-log");
    let rebuilt: TimelineEntry[] = [];
    for (const e of forged) rebuilt = await appendEntry(rebuilt, e.event, e.at);
    expect(await verifyTimeline(rebuilt)).toBe(-1);
    expect(await verifyContent(rebuilt)).toBe(1);
  });
  it("refuses an empty summary and clips a huge one", async () => {
    await expect(recordMilestone([], { kind: "note", vendorId: "v", summary: "   " }, "2026-12-01T00:00:00Z")).rejects.toThrow(/what happened/);
    const long = await recordMilestone([], { kind: "note", vendorId: "v", summary: "x".repeat(5000) }, "2026-12-01T00:00:00Z");
    expect(String(long[0].event.summary)).toHaveLength(1000);
  });
  it("filters by vendor or invoice and feeds the chargeback and SEPA dossier", async () => {
    const log = await build();
    expect(milestonesFor(log, { invoiceId: "i1" })).toHaveLength(2);
    expect(milestonesFor(log, { vendorId: "w" })).toHaveLength(1);
    const lines = dossierLines(milestonesFor(log, { invoiceId: "i1" }), log);
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain("2026-12-01  Dispute sent: Emailed billing about the VAT (ref T-1)");
    expect(lines[0]).toContain(String(log[0].event.contentSha256).slice(0, 16));
    expect(lines[2]).toContain(log[2].hash);
    expect(dossierLines([], log)).toEqual([]);
    const inv = bill("i1", "v", "2026-11-01", [li("1", "Plan", "1", "100.00")], { total: "100.00" });
    const finding = { id: "i1:tax", invoiceId: "i1", ruleId: "tax" as const, classification: "REVIEW_NEEDED" as const, severity: "medium" as const, title: "VAT too high", explanation: "", expected: "0.00", actual: "19.00", difference: "19.00", evidence: [], confidence: "high" as const, confidenceReason: "", uncertainty: "", recommendedAction: "", amountAtRisk: "19.00" };
    const letter = buildRailLetter({ rail: "card", jurisdiction: "NL", invoice: inv, findings: [finding], disputedCents: 1900, sender: "A", today: "2026-12-06", debitDate: "2026-11-02", timeline: lines });
    if ("error" in letter) throw new Error(letter.error);
    expect(letter.body).toContain("Record of my steps so far");
    expect(letter.body).toContain(log[2].hash);
    const plain = buildRailLetter({ rail: "card", jurisdiction: "NL", invoice: inv, findings: [finding], disputedCents: 1900, sender: "A", today: "2026-12-06", debitDate: "2026-11-02" });
    if ("error" in plain) throw new Error(plain.error);
    expect(plain.body).not.toContain("Record of my steps");
  });
});

import { checkSeal, keyFingerprint, newSealKey, sealChain } from "./evidenceSeal";
import { milestoneFromEvent } from "./evidenceMap";
import { ownRateEvidence, ownRateLines } from "./rateCards";
import { RATES_AS_OF, ratesStale } from "./vatAuditor";
import { appendEntry } from "../tamper-log";
import { parseLeverage, restoreLeverage, rawTimeline, readSeals } from "../leverage-store";
import { rateCardStore, timelineStore } from "../prefs";
import type { RecoveryRecord } from "../types";

describe("limits fixed", () => {
  it("seals the chain head with a device key and notices any later change", async () => {
    const log = await (async () => { let l: TimelineEntry[] = []; for (const t of ["a", "b", "c"]) l = await recordMilestone(l, { kind: "note", vendorId: "v", summary: t }, `2026-12-0${l.length + 1}T10:00:00.000Z`); return l; })();
    const key = await newSealKey();
    const seal = await sealChain(log.slice(0, 2), key, "2026-12-05T12:00:00.000Z");
    expect(seal.head).toBe(log[1].hash);
    expect(await checkSeal(seal, log)).toBe("valid"); // later entries are fine
    expect(await keyFingerprint(seal.publicKey)).toMatch(/^[0-9a-f]{16}$/);
    const edited = structuredClone(log); edited[0].event.summary = "changed";
    expect(await checkSeal(seal, edited)).toBe("chain-changed");
    expect(await checkSeal({ ...seal, at: "2026-01-01T00:00:00.000Z" }, log)).toBe("bad-signature");
    const other = await newSealKey();
    expect(await checkSeal({ ...seal, publicKey: (await sealChain(log, other, "x")).publicKey }, log)).toBe("bad-signature");
    await expect(sealChain([], key, "x")).rejects.toThrow(/nothing to seal/);
    const broken = structuredClone(log); broken[1].event.summary = "x";
    await expect(sealChain(broken, key, "x")).rejects.toThrow(/already broken/);
  });
  it("puts a case's contact and promise on the timeline, not a counter-offer", () => {
    const r = { id: "c", vendorId: "v", vendorName: "Telco", invoiceId: "i1", title: "Modem fee", amount: "120.00", currency: "EUR" } as RecoveryRecord;
    expect(milestoneFromEvent(r, { kind: "contacted", text: "Emailed billing", date: "2026-12-01" })).toMatchObject({ kind: "dispute_sent", vendorId: "v", invoiceId: "i1", summary: "Emailed billing", amountCents: 12000 });
    expect(milestoneFromEvent(r, { kind: "promise", amount: "120.00", reference: "CN-9", date: "2026-12-20" } as never)).toMatchObject({ kind: "vendor_promise", amountCents: 12000, reference: "CN-9", promisedBy: "2026-12-20" });
    expect(milestoneFromEvent(r, { kind: "counter", amount: "60.00", date: "2026-12-02" } as never)).toBeNull();
    expect(milestoneFromEvent(r, { kind: "note", text: "x" })).toBeNull();
  });
  it("restores a verified timeline and cards from a backup, and refuses a tampered one", async () => {
    let log: TimelineEntry[] = [];
    log = await recordMilestone(log, { kind: "vendor_promise", vendorId: "v", summary: "Promised credit" }, "2026-12-01T00:00:00.000Z");
    const good = await restoreLeverage({ timeline: log, rateCards: JSON.stringify([{ id: "u", category: "Telecom", discountMinPct: "5", discountMaxPct: "9" }, { id: "bad", category: "Telecom", discountMinPct: "9", discountMaxPct: "5" }]), settings: JSON.stringify({ buyerCountry: "nl", rateOverrides: { DE: ["19", "x", "7"] }, supplierCountry: { v: "DE" } }) });
    expect(good).toMatchObject({ timeline: 1, cards: 1, skipped: [] });
    expect(rawTimeline()).toHaveLength(1);
    expect(parseLeverage(JSON.stringify({ rateOverrides: { DE: ["19", "x", "7"], XX1: ["5"] } })).rateOverrides).toEqual({ DE: ["19", "7"] });
    const forged = structuredClone(log); forged[0].event.summary = "Promised everything";
    timelineStore.set(""); 
    const bad = await restoreLeverage({ timeline: forged });
    expect(bad.timeline).toBe(0);
    expect(bad.skipped[0]).toMatch(/did not verify/);
    expect(rawTimeline()).toHaveLength(0);
    expect(readSeals("not json")).toEqual([]);
    rateCardStore.set("");
  });
  it("lets you override VAT rates and says when the built-in table is old", () => {
    const inv = bill("v1", "v", "2026-11-01", [li("1", "Hosting", "1", "100.00", { taxRate: "21" })], { taxAmount: "21.00", total: "121.00" });
    expect(auditVat(inv, { supplierCountry: "DE" }).map((f) => f.code)).toEqual(["rate-unusual"]);
    expect(auditVat(inv, { supplierCountry: "DE", rateOverride: ["21", "7"] })).toEqual([]);
    const f = auditVat(inv, { supplierCountry: "DE", rateOverride: ["19"] })[0];
    expect(f.detail).toContain("Rates you confirmed for DE: 19%");
    expect(auditVat(inv, { supplierCountry: "XX", rateOverride: ["19"] }).map((x) => x.code)).toEqual(["rate-unusual"]); // a country with no table works once you give the rates
    expect(RATES_AS_OF).toBe("2026-12");
    expect(ratesStale("2027-12-31")).toBe(false);
    expect(ratesStale("2028-01-01")).toBe(true);
  });
  it("benchmarks against your own earlier price, exactly", () => {
    const b = (id: string, date: string, unit: string) => bill(id, "t", date, [li("1", "Fibre 500 monthly", "2", unit)]);
    const ev = ownRateEvidence([b("a", "2026-01-01", "40.00"), b("b", "2026-04-01", "40.00"), b("c", "2026-07-01", "45.00"), b("d", "2026-10-01", "48.00")], "t");
    expect(ev).toEqual([{ description: "Fibre 500 monthly", bestUnit: "40.00", bestDate: "2026-01-01", latestUnit: "48.00", latestDate: "2026-10-01", yearlyCents: 8 * 2 * 4 * 100 }]);
    expect(ownRateLines(ev, "EUR")[0]).toContain("Ask for the earlier price back: €64.00 a year.");
    expect(ownRateEvidence([b("a", "2026-01-01", "40.00"), b("b", "2026-04-01", "40.00")], "t")).toEqual([]);
    expect(ownRateEvidence([b("a", "2026-01-01", "40.00")], "t")).toEqual([]);
    const v: Vendor = { id: "t", name: "Telco", category: "Other", billing: "fixed", monitoring: { enabled: true, notify: false } };
    const pb = buildNegotiationPlaybook(v, [b("a", "2026-01-01", "40.00"), b("b", "2026-04-01", "40.00"), b("c", "2026-07-01", "45.00"), b("d", "2026-10-01", "48.00")], "2026-12-06")!;
    expect(pb.talkingPoints.some((t) => t.startsWith('You paid €40.00 for "Fibre 500 monthly"'))).toBe(true);
  });
  it("says what a scan did not find and when the text contradicts itself", () => {
    const s = scanContract("Notice period of 30 days. Elsewhere: 3 months notice applies to business customers. Renews on 2027-04-01 or ends on 2027-05-01.");
    expect(s.conflicts.length).toBeGreaterThanOrEqual(1);
    expect(s.conflicts[0]).toMatch(/Different notice periods/);
    expect(s.notFound).toEqual(expect.arrayContaining(["early-termination fee", "price-change clause"]));
    expect(scanContract("Hello").notFound).toHaveLength(6);
  });
});
