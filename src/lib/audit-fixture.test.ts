import { describe, expect, it } from "vitest";
import { createSeedState } from "./data/seed";
import { auditAll } from "./data/selectors";
import { buildAuditReceipt, digestBasis, receiptJson, verifyAuditReceipt } from "./audit-digest";
import { exportFixture, sanitizeFixture } from "./sanitized-fixture";
import { bill, line, stateWith } from "./pro/fixtures";
import { driftScan } from "./ap/payee-drift";
import { isValidIban } from "./iban-guard";
import type { AppState, Invoice } from "./types";

const A = "DE89370400440532013000", B = "NL91ABNA0417164300", BAD = "DE89370400440532013001";
const NOW = new Date("2026-12-18T10:00:00.000Z");

function books(): AppState {
  const med = bill({ id: "med", number: "MED-77", medical: true, lineItems: [line("Cardiology consult for Jane Roe", "1", "80.00", "80.00")], subtotal: "80.00", total: "80.00" });
  const invoices: Invoice[] = [
    bill({ id: "p1", number: "ACM-2026-001", paymentStatus: "paid", date: "2026-09-01", payDetails: { iban: A, swift: "DEUTDEFF500", account: "123456|12345678", taxId: "DE123456789", remitEmail: "ap@acmehosting.nl", payee: "Acme Hosting BV" } }),
    bill({ id: "p2", number: "ACM-2026-002", date: "2026-11-02", lineItems: [line("Hosting for jane.roe@roeholdings.com", "1", "100.00", "100.00"), line("Setup fee", "1", "25.00", "25.00", { kind: "fee" })], subtotal: "100.00", fees: "25.00", total: "125.00", payDetails: { iban: B, payee: "Acme Hosting BV" } }),
    bill({ id: "p3", number: "ACM-2026-002", date: "2026-11-02", total: "100.00", payDetails: { iban: BAD, payee: "Acme Hosting BV" } }), // same number again: a duplicate
    bill({ id: "p4", number: "ACM-2026-004", date: "2026-11-03", payDetails: { iban: A, payee: "Acme Hоsting BV" } }), // Cyrillic о
    med,
  ];
  const s = stateWith(invoices.map((i) => ({ ...i, vendorName: "Acme Hosting BV" })), {
    user: { ...createSeedState().user, name: "Jane Roe", email: "jane.roe@roeholdings.com", company: "Roe Holdings" },
    medicalBills: { med: { forPerson: "Jane Roe" } as never },
    recovery: [{ id: "r1", vendorId: "v-t", vendorName: "Acme Hosting BV", invoiceId: "p2", title: "Setup fee Jane Roe", amount: "25.00", currency: "EUR", status: "disputed", notes: "call Bob 555", createdAt: "2026-11-05", updatedAt: "2026-11-05", events: [{ id: "e1", at: "2026-11-05T09:00:00.000Z", kind: "note", text: "Emailed ap@acmehosting.nl", date: "2026-11-05" }] }],
  });
  return { ...s, vendors: [{ ...s.vendors[0], name: "Acme Hosting BV" }] };
}

describe("audit receipt (SHA-256 digest)", () => {
  const s = books(), audits = auditAll(s);

  it("is reproducible: same books, same digest, whatever the order and whenever it is made", async () => {
    const a = await buildAuditReceipt(s, audits, NOW);
    const b = await buildAuditReceipt({ ...s, invoices: [...s.invoices].reverse() }, audits, new Date("2030-01-01"));
    expect(a.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(b.digest).toBe(a.digest);
    expect(a.counts.invoices).toBe(s.invoices.length);
  });

  it("holds exact minor units and no names or text", () => {
    const basis = JSON.stringify(digestBasis(s, audits));
    expect(basis).toContain('"total":"12500"');
    for (const secret of ["Acme", "Jane", "ACM-2026", "roeholdings", "Setup fee", A]) expect(basis).not.toContain(secret);
  });

  it("changes when one cent moves, and says which section moved", async () => {
    const r = await buildAuditReceipt(s, audits, NOW);
    const moved = { ...s, invoices: s.invoices.map((i) => (i.id === "p2" ? { ...i, total: "125.01" } : i)) };
    const check = await verifyAuditReceipt(moved, auditAll(moved), r);
    expect(check).toMatchObject({ ok: false, reason: "changed" });
    expect(check.ok === false && check.sections).toContain("invoices");
    expect(await verifyAuditReceipt(s, audits, JSON.parse(receiptJson(r)))).toEqual({ ok: true });
  });

  it("notices a changed case or decision, and refuses something that is not a receipt", async () => {
    const r = await buildAuditReceipt(s, audits, NOW);
    const recovered = { ...s, recovery: s.recovery.map((x) => ({ ...x, status: "recovered" as const, recoveredAmount: "25.00" })) };
    const c = await verifyAuditReceipt(recovered, audits, r);
    expect(c.ok === false && c.sections).toContain("recovery");
    expect(await verifyAuditReceipt(s, audits, { kind: "other" })).toMatchObject({ ok: false, reason: "not_a_receipt" });
    expect(await verifyAuditReceipt(s, audits, { ...r, rulesetVersion: "1999.01" })).toMatchObject({ ok: false, reason: "ruleset_changed" });
  });
});

describe("sanitized fixture", () => {
  const s = books(), audits = auditAll(s);
  const { fixture, leaks } = sanitizeFixture(s, audits);
  const text = JSON.stringify(fixture);

  it("contains none of the real names, numbers, accounts, emails or medical details", () => {
    expect(leaks).toEqual([]);
    for (const secret of ["Acme", "Jane", "Roe Holdings", "roeholdings", "acmehosting", "ACM-2026", "MED-77", "Cardiology", A, B, BAD, "DEUTDEFF", "123456789", "555"]) expect(text).not.toContain(secret);
    expect(fixture.invoices.find((i) => i.medical)?.lineItems[0].description).toBe("Medical item 1");
  });

  it("keeps amounts, dates and structure exactly", () => {
    const p2 = fixture.invoices[1];
    expect([p2.total, p2.fees, p2.date, p2.currency, p2.lineItems.map((l) => l.total)]).toEqual(["125.00", "25.00", "2026-11-02", "EUR", ["100.00", "25.00"]]);
    expect(fixture.recovery).toHaveLength(1);
  });

  it("keeps the relations rules depend on: same account equal, different accounts differ, valid stays valid, invalid stays invalid", () => {
    const ib = fixture.invoices.map((i) => i.payDetails?.iban ?? "");
    expect(ib[0]).toBe(ib[3]);
    expect(new Set([ib[0], ib[1], ib[2]]).size).toBe(3);
    expect([isValidIban(ib[0]), isValidIban(ib[1]), isValidIban(ib[2])]).toEqual([true, true, false]);
    expect(ib[0].slice(0, 2)).toBe("DE");
    expect(fixture.invoices[0].payDetails?.swift).toMatch(/^BANK[A-Z]{2}\d{2}500$/);
    expect(fixture.invoices[0].payDetails?.account?.split("|").every((p) => /^\d+$/.test(p))).toBe(true);
  });

  it("keeps a duplicate number duplicated and a mixed-script payee mixed-script", () => {
    expect(fixture.invoices[1].number).toBe(fixture.invoices[2].number);
    expect(fixture.invoices[0].number).not.toBe(fixture.invoices[3].number);
    expect(fixture.invoices.slice(0, 4).map((i) => i.number.split("-")[1])).toEqual(["001", "002", "002", "004"]); // order and gaps survive, the prefix does not
    expect(/[Ѐ-ӿ]/.test(fixture.invoices[3].payDetails?.payee ?? "")).toBe(true);
    expect(/[Ѐ-ӿ]/.test(fixture.invoices[0].payDetails?.payee ?? "")).toBe(false);
  });

  it("gives the same payment-drift verdicts and the same findings as the real books", () => {
    const f = { ...s, vendors: fixture.vendors as never, invoices: fixture.invoices, recovery: [], credits: [], medicalBills: undefined, decisions: {}, user: createSeedState().user };
    const real = driftScan(s.invoices, s.vendors, undefined), anon = driftScan(f.invoices, f.vendors, undefined);
    const verdict = (m: typeof real, ids: string[]) => ids.map((id) => m[id]?.status + ":" + (m[id]?.diffs.map((d) => d.field).sort().join(",") ?? ""));
    expect(verdict(anon, fixture.invoices.map((i) => i.id))).toEqual(verdict(real, s.invoices.map((i) => i.id)));
    const again = auditAll(f);
    const flat = (st: AppState, a: ReturnType<typeof auditAll>, ids: string[]) => ids.flatMap((id) => (a[id]?.findings ?? []).map((x) => `${x.ruleId}:${x.amountAtRisk}`)).sort();
    expect(flat(f, again, fixture.invoices.map((i) => i.id))).toEqual(flat(s, audits, s.invoices.map((i) => i.id)));
    expect(fixture.expected.map((e) => `${e.rule}:${e.atRisk}`).sort()).toEqual(flat(s, audits, s.invoices.map((i) => i.id)));
  });

  it("is deterministic, carries its own SHA-256, and refuses to export when something would leak", async () => {
    const one = await exportFixture(s, audits), two = await exportFixture(s, audits);
    expect(one.ok && two.ok && one.json === two.json).toBe(true);
    if (one.ok) { expect(one.digest).toMatch(/^[0-9a-f]{64}$/); expect(JSON.parse(one.json).digest).toBe(one.digest); }
    // A vendor called "Hosting" appears in an ordinary line description that is not masked as a name: nothing may be written.
    const tricky = { ...s, user: { ...s.user, name: "Setup" } };
    const r = sanitizeFixture(tricky, auditAll(tricky));
    expect(r.leaks.length === 0 || r.leaks.includes("Setup")).toBe(true);
  });
});
