import { describe, expect, it } from "vitest";
import { buildBundle, buildScrubbedBundle, replayBundle } from "./audit/replay";
import { auditAllUncached } from "./data/selectors";
import { baselinePolicy } from "./credits";
import { createSeedState } from "./data/seed";
import { matcher, maskText } from "./redact";
import { todayISO, daysBetweenISO } from "./calendar-date";
import type { AppState, Invoice } from "./types";

const seed = createSeedState();
const base = seed.invoices.find((i) => !i.isCredit && !i.voided)!;
const bill = (over: Partial<Invoice>): Invoice => ({ ...base, id: "a", number: "Z-100", date: "2026-03-01", dueDate: "2026-03-31", createdAt: 1, source: "upload", ...over });
const stateOf = (...invoices: Invoice[]): AppState => ({ ...seed, invoices, recovery: [], credits: [], decisions: {} });
const dupes = (s: AppState, id: string) => auditAllUncached(s, baselinePolicy(s), "2026-04-01")[id].findings.filter((f) => f.ruleId === "duplicate_invoice");
const SHA = "a".repeat(64), OTHER = "b".repeat(64);

describe("same file versus suspected double charge", () => {
  it("a second copy of the same file claims no money", () => {
    const [f] = dupes(stateOf(bill({ sourceSha256: SHA }), bill({ id: "b", createdAt: 2, sourceSha256: SHA })), "b");
    expect(f.title).toBe("The same file is saved twice");
    expect(f.amountAtRisk).toBe("0.00");
  });
  it("two different files with the same figures are still a suspected double charge", () => {
    const [f] = dupes(stateOf(bill({ sourceSha256: SHA }), bill({ id: "b", createdAt: 2, sourceSha256: OTHER })), "b");
    expect(f.id).toContain("exact-a");
    expect(Number(f.amountAtRisk)).toBeGreaterThan(0);
  });
  it("one file listing two different bills is not called the same bill", () => {
    const [f] = dupes(stateOf(bill({ sourceSha256: SHA }), bill({ id: "b", number: "Q-555", date: "2026-03-03", createdAt: 2, sourceSha256: SHA })), "b");
    expect(f.id).toContain("near-a");
  });
  it("a third, different file is still reported when a same-file copy exists", () => {
    const s = stateOf(bill({ sourceSha256: OTHER }), bill({ id: "b", createdAt: 2, sourceSha256: SHA }), bill({ id: "c", createdAt: 3, sourceSha256: SHA }));
    expect(dupes(s, "c")[0].id).toContain("exact-a");
  });
});

describe("day buckets", () => {
  it("counts calendar days across month, year and clock-change boundaries", () => {
    expect(daysBetweenISO("2026-03-28", "2026-03-30")).toBe(2);
    expect(daysBetweenISO("2026-12-31", "2027-01-01")).toBe(1);
  });
  it("takes today from the person's calendar, just after and just before local midnight", () => {
    expect(todayISO(new Date(2026, 5, 2, 0, 5))).toBe("2026-06-02");
    expect(todayISO(new Date(2026, 5, 2, 23, 55))).toBe("2026-06-02");
  });
});

describe("replay", () => {
  const s = stateOf(bill({ sourceSha256: SHA }), bill({ id: "b", createdAt: 2, sourceSha256: OTHER }));
  it("records the day and engine, and reproduces months later", async () => {
    const b = (await buildBundle(s, "b", new Date(2026, 3, 1, 0, 5)))!;
    expect(b.asOf).toBe("2026-04-01");
    expect(await replayBundle(s, b)).toEqual({ intact: true, reproduced: true });
    expect((await buildBundle(s, "b", new Date(2026, 3, 1, 0, 5)))!.sha256).toBe(b.sha256);
  });
  it("says when the rules have changed since", async () => {
    const b = (await buildBundle(s, "b"))!;
    expect((await replayBundle(s, { ...b, engineVersion: "2000.1.1" })).engineChanged).toBe(true);
  });
  it("makes a privacy copy without history, settings or personal details", async () => {
    const t = stateOf(bill({ number: "INV-77812", lineItems: [{ ...base.lineItems[0], description: "Line for card ending in 4242, call 020 123 4567" }] }));
    const copy = (await buildScrubbedBundle(t, "a"))!;
    const text = JSON.stringify(copy);
    for (const secret of ["INV-77812", "4242", "020 123 4567"]) expect(text).not.toContain(secret);
    expect("inputs" in copy).toBe(false);
    expect(copy.redacted).toBe(true);
    expect(copy.invoiceId).toBe("a");
  });
});

describe("masking", () => {
  const res = matcher([]);
  it.each([
    "Card **** 4242", "Visa •••• 1881", "xxxx-xxxx-xxxx-1111", "card ending in 4242", "4111 1111 1111 1111",
    "(555) 123-4567", "555-123-4567", "06-12345678", "020 123 4567", "Tel: 071 5123456", "+31 20 123 4567",
    "Account number: 1234 5678", "Sort code 20-00-00", "Customer no. 44 55 66",
    "PO Box 1234", "Postbus 99", "Springfield, IL 62704", "12 Baker Street", "Hauptstraße 5", "12 rue de Rivoli",
  ])("masks %s", (t) => expect(maskText(t, res)).toContain("*"));
  it.each([
    "€1,234.56", "1.234,56", "2026-12-05", "05-12-2026", "5 Dec 2026", "period ending 2026-12-31", "Qty 3 x 120.00", "01-01-2026 to 31-01-2026",
    "Account total 1234.56", "VAT 21% 210.00", "Northwind Hosting", "NL•• •••• 4300",
  ])("leaves %s alone", (t) => expect(maskText(t, res)).toBe(t));
  it("stays fast on a long line of digits and spaces", () => {
    const t0 = performance.now();
    maskText("0 1 2 3 4 5 6 7 8 9 ".repeat(5000) + "account ".repeat(2000), res);
    expect(performance.now() - t0).toBeLessThan(1500);
  });
});
