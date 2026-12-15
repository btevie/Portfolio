import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { detectSummaryBill, duplicateAndUnitChecks, fromInvoice, itemizedBillRequest, medicalDisputeLetter, medicalWorkpaperCsv, MedicalVault, memoryStore, reconcileEob, redactDeep, redactPhi, runMedicalAudit, stayDateChecks, timeUnitChecks, unbundlingChecks } from "./index";
import type { Eob, ProviderBill, ProviderLine, WorkspaceBill } from "./index";

const PASS = "correct horse battery staple";
const line = (o: Partial<ProviderLine> & { id: string }): ProviderLine => ({ description: "Service", units: 1, amountMinor: 10000, ...o });
const bill = (lines: ProviderLine[], o: Partial<ProviderBill> = {}): ProviderBill => ({ currency: "USD", lines, ...o });
const sample = (id = "b1"): WorkspaceBill => ({ id, title: "Knee MRI", provider: "City Imaging", createdAt: "2026-12-01", bill: bill([line({ id: "l1", code: "73721", description: "MRI knee Jane Roe", amountMinor: 123456 })]), phi: { names: ["Jane Roe"] }, blobIds: [] });
const vault = (s = memoryStore(), idleMs?: number) => ({ s, v: new MedicalVault(s, { iterations: 100_000, idleMs }) });

describe("sealed medical vault", () => {
  afterEach(() => vi.useRealTimers());

  it("round-trips bills and attached files, and stores only ciphertext", async () => {
    const { s, v } = vault();
    await v.create(PASS);
    await v.putBill(sample());
    await v.putBlob("f1", new Uint8Array([1, 2, 3, 250]), "application/pdf");
    const raw = JSON.stringify([...s.raw.values()]);
    for (const secret of ["Jane Roe", "73721", "City Imaging", "123456", "Knee"]) expect(raw).not.toContain(secret);
    expect((await v.getBill("b1"))?.bill.lines[0].amountMinor).toBe(123456);
    expect([...(await v.getBlob("f1"))!.bytes]).toEqual([1, 2, 3, 250]);
    // a new session needs the passphrase
    const again = new MedicalVault(s);
    expect(await again.state()).toBe("locked");
    await expect(again.unlock("wrong passphrase here")).rejects.toThrow(/Wrong passphrase/);
    await again.unlock(PASS);
    expect((await again.listBills()).map((b) => b.id)).toEqual(["b1"]);
  });

  it("uses a fresh random 16-byte salt and a fresh IV every time", async () => {
    const a = vault(), b = vault();
    await a.v.create(PASS); await b.v.create(PASS);
    const sa = a.s.raw.get("meta")!.salt!, sb = b.s.raw.get("meta")!.salt!;
    expect(atob(sa).length).toBe(16);
    expect(sa).not.toBe(sb);
    await a.v.putBill(sample("x")); const iv1 = a.s.raw.get("x")!.iv; await a.v.putBill(sample("x"));
    expect(a.s.raw.get("x")!.iv).not.toBe(iv1);
  });

  it("rejects tampered ciphertext, swapped records and a doctored header", async () => {
    const { s, v } = vault();
    await v.create(PASS);
    await v.putBill(sample("a")); await v.putBill(sample("b"));
    const a = s.raw.get("a")!;
    s.raw.set("a", { ...a, data: a.data.slice(0, -6) + (a.data.endsWith("AAAAAA") ? "BBBBBB" : "AAAAAA") });
    await expect(v.getBill("a")).rejects.toThrow(/integrity/);
    s.raw.set("a", { ...s.raw.get("b")!, id: "a" }); // another record's ciphertext under this id
    await expect(v.getBill("a")).rejects.toThrow(/integrity/);
    const meta = s.raw.get("meta")!;
    s.raw.set("meta", { ...meta, iterations: 1 });
    await expect(new MedicalVault(s).unlock(PASS)).rejects.toThrow(/Wrong passphrase/);
  });

  it("refuses a weak passphrase", async () => {
    await expect(vault().v.create("short")).rejects.toThrow(/at least/);
  });

  it("locks on demand: key dropped, listeners told, reads refused", async () => {
    const { v } = vault();
    await v.create(PASS); await v.putBill(sample());
    const told = vi.fn(); v.onLock(told);
    v.lock();
    expect(told).toHaveBeenCalledTimes(1);
    expect(v.unlocked).toBe(false);
    await expect(v.getBill("b1")).rejects.toThrow(/locked/);
    await expect(v.putBill(sample("z"))).rejects.toThrow(/locked/);
  });

  it("locks after the idle time, and activity postpones it", async () => {
    vi.useFakeTimers();
    const { v } = vault(memoryStore(), 1000);
    await v.create(PASS);
    vi.advanceTimersByTime(900); v.touch(); vi.advanceTimersByTime(900);
    expect(v.unlocked).toBe(true);
    vi.advanceTimersByTime(200);
    expect(v.unlocked).toBe(false);
  });

  it("locks when the tab is hidden or the page closes", async () => {
    const mk = () => { const win = new EventTarget(), doc = Object.assign(new EventTarget(), { hidden: false }); return { win, doc }; };
    for (const trigger of ["hide", "pagehide", "beforeunload"] as const) {
      const { v } = vault(); await v.create(PASS);
      const { win, doc } = mk();
      v.attachAutoLock(win as unknown as Window, doc as unknown as Document);
      if (trigger === "hide") { doc.hidden = true; doc.dispatchEvent(new Event("visibilitychange")); } else win.dispatchEvent(new Event(trigger));
      expect(v.unlocked, trigger).toBe(false);
    }
    const { v } = vault(); await v.create(PASS);
    const { win, doc } = mk();
    const off = v.attachAutoLock(win as unknown as Window, doc as unknown as Document);
    doc.dispatchEvent(new Event("visibilitychange")); // visible again: stays unlocked
    expect(v.unlocked).toBe(true);
    off(); win.dispatchEvent(new Event("pagehide"));
    expect(v.unlocked).toBe(true);
  });

  it("a write that was in flight when the vault locked is not stored", async () => {
    const { s, v } = vault();
    await v.create(PASS);
    const p = v.putBill(sample("late"));
    v.lock();
    await expect(p).rejects.toThrow(/locked/);
    expect(s.raw.has("late")).toBe(false);
  });

  it("backups are encrypted only: plain files are refused and a sealed one restores", { timeout: 60_000 }, async () => {
    const { v } = vault();
    await v.create(PASS);
    await v.putBill({ ...sample(), blobIds: ["f1"] }); await v.putBlob("f1", new Uint8Array([9, 8, 7]), "image/png");
    await expect(v.exportBackup("short")).rejects.toThrow(/at least/);
    const file = await v.exportBackup("another long passphrase");
    expect(file).not.toContain("Jane"); expect(file).not.toContain("73721");
    const other = vault(); await other.v.create(PASS);
    await expect(other.v.importBackup(JSON.stringify({ bills: [sample()] }), "x")).rejects.toThrow(/Only encrypted/);
    await expect(other.v.importBackup(file, "not the passphrase")).rejects.toThrow(/Wrong passphrase/);
    expect(await other.v.importBackup(file, "another long passphrase")).toBe(1);
    expect([...(await other.v.getBlob("f1"))!.bytes]).toEqual([9, 8, 7]);
    v.lock();
    await expect(v.exportBackup("another long passphrase")).rejects.toThrow(/locked/);
  });

  it("makes no network calls", () => {
    for (const f of readdirSync(__dirname).filter((n) => n.endsWith(".ts") && !n.endsWith(".test.ts")))
      expect(readFileSync(join(__dirname, f), "utf8"), f).not.toMatch(/\bfetch\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource|importScripts/);
  });
});

describe("PHI redaction", () => {
  const phi = { names: ["Jane Roe"], birthDates: ["03/14/1984"] };
  it("masks names, birth dates, member, policy, MRN, SSN and diagnosis codes", () => {
    const t = "Patient: Jane Roe (Roe, Jane) DOB: 03/14/1984. Member ID: XYZ123456789, Policy # P-99881, MRN 00482913, SSN 123-45-6789. Dx: E11.65, I10. Also born 03/14/1984.";
    const r = redactPhi(t, phi);
    for (const s of ["Jane", "Roe", "03/14/1984", "XYZ123456789", "99881", "00482913", "123-45-6789", "E11.65", "I10"]) expect(r, s).not.toContain(s);
    expect(r).toContain("[NAME]"); expect(r).toContain("[DOB]"); expect(r).toContain("[MEMBER ID]"); expect(r).toContain("[MRN]"); expect(r).toContain("[SSN]"); expect(r).toContain("[DIAGNOSIS]");
  });
  it("keeps money, service dates and procedure codes", () => {
    const t = "Service 2026-11-02 CPT 99213 J1234 billed $1,234.56 allowed 410.00 you owe 82.10 (1234.56)";
    expect(redactPhi(t, phi)).toBe(t);
  });
  it("does not mask ordinary words after a label, and masks the dot style", () => {
    expect(redactPhi("Call member services for help", {})).toBe("Call member services for help");
    expect(redactPhi("Jane Roe", phi, "dots")).toBe("••••••");
  });
  it("redacts every string in a record but leaves numbers alone", () => {
    const x = redactDeep({ patient: "Jane Roe", note: "MRN: 1234567", amountMinor: 123456, lines: [{ d: "visit Jane Roe" }] }, phi);
    expect(x).toEqual({ patient: "[NAME]", note: "MRN: [MRN]", amountMinor: 123456, lines: [{ d: "visit [NAME]" }] });
  });
});

describe("provider bill vs EOB", () => {
  const eob = (o: Partial<Eob> = {}): Eob => ({ lines: [{ id: "e1", label: "MRI knee", code: "73721", serviceDate: "2026-11-02", billedMinor: 120000, allowedMinor: 45000, insurerPaidMinor: 36000, patientRespMinor: 9000 }, { id: "e2", label: "Office visit", code: "99213", serviceDate: "2026-11-02", billedMinor: 20000, allowedMinor: 12000, insurerPaidMinor: 9000, patientRespMinor: 3000 }], ...o });
  const b = (o: Partial<ProviderBill> = {}) => bill([line({ id: "l1", code: "73721", serviceDate: "2026-11-02", amountMinor: 120000 }), line({ id: "l2", code: "99213", serviceDate: "2026-11-02", amountMinor: 20000 })], o);

  it("flags balance billing when the extra fits inside the contractual write-off", () => {
    // EOB: you owe 90.00 + 30.00 = 120.00. Statement asks 400.00. Write-off = (1200−450) + (200−120) = 830.00.
    const r = reconcileEob(b({ patientBalanceMinor: 40000 }), eob());
    const f = r.find((x) => x.kind === "balance_billing")!;
    expect(f.amountMinor).toBe(28000);
    expect(f.proof).toEqual(["Statement asks you for 400.00 USD", "EOB patient responsibility (sum of 2 lines) = 120.00 USD", "400.00 USD − 120.00 USD = 280.00 USD more than the EOB says you owe", "EOB contractual write-off (billed − allowed) = 830.00 USD; the extra 280.00 USD fits inside it"]);
  });
  it("calls it a plain mismatch when the extra exceeds anything written off", () => {
    const e = eob(); e.lines.forEach((l) => (l.billedMinor = l.allowedMinor!)); // no write-off
    expect(reconcileEob(b({ patientBalanceMinor: 15000 }), e).map((x) => [x.kind, x.amountMinor])).toEqual([["patient_responsibility_mismatch", 3000]]);
  });
  it("is quiet when the statement matches the EOB", () => {
    expect(reconcileEob(b({ patientBalanceMinor: 12000, insuranceCreditedMinor: 45000 }), eob())).toEqual([]);
  });
  it("flags an insurer payment the statement never credited", () => {
    const f = reconcileEob(b({ patientBalanceMinor: 12000, insuranceCreditedMinor: 36000 }), eob()).find((x) => x.kind === "uncredited_insurer_payment")!;
    expect(f.amountMinor).toBe(9000);
    expect(f.proof[2]).toBe("450.00 USD − 360.00 USD = 90.00 USD not credited");
  });
  it("reports an EOB that does not add up, with no amount to dispute", () => {
    const e = eob({ totals: { patientRespMinor: 13000 } }); e.lines[0].patientRespMinor = 8000;
    const k = reconcileEob(b(), e).filter((x) => x.kind === "eob_inconsistent");
    expect(k.map((x) => x.id)).toEqual(["eob-inconsistent-e1", "eob-total-resp"]);
    expect(k.every((x) => x.amountMinor === 0)).toBe(true);
  });
  it("does arithmetic in integers, so 0.10 + 0.20 stays exact", () => {
    const e: Eob = { lines: [{ id: "e", label: "x", billedMinor: 30, allowedMinor: 30, insurerPaidMinor: 20, patientRespMinor: 10 }, { id: "f", label: "y", billedMinor: 30, allowedMinor: 30, insurerPaidMinor: 10, patientRespMinor: 20 }] };
    expect(reconcileEob(bill([], { patientBalanceMinor: 31 }), e)[0].amountMinor).toBe(1);
    expect(reconcileEob(bill([], { patientBalanceMinor: 30 }), e)).toEqual([]);
  });
  it("takes modifiers only from right after the code, never from a date", () => {
    const mk = (d: string) => ({ id: "i", currency: "USD", total: "1.00", lineItems: [{ id: "a", description: d, quantity: "1", unitPrice: "1", total: "1.00", kind: "item" }] }) as never;
    expect(fromInvoice(mk("85025 CBC 2026-11-25")).bill.lines[0].modifiers).toBeUndefined();
    expect(fromInvoice(mk("99213-25 visit 2026-11-02")).bill.lines[0].modifiers).toEqual(["25"]);
    expect(fromInvoice(mk("73721 mod LT,RT knee")).bill.lines[0].modifiers).toEqual(["LT", "RT"]);
  });
  it("reads an existing medical invoice into the same checks", () => {
    const inv = { id: "i", currency: "USD", total: "400.00", lineItems: [{ id: "a", description: "73721 MRI knee 2026-11-02", quantity: "1", unitPrice: "1200.00", total: "1200.00", kind: "item" }] } as never;
    const { bill: pb, eob: pe } = fromInvoice(inv, { deadlines: [], eobLines: [{ id: "e", label: "MRI knee", code: "73721", patientOwes: "90.00", allowed: "450.00" }] } as never);
    expect(pb.lines[0]).toMatchObject({ code: "73721", serviceDate: "2026-11-02", amountMinor: 120000 });
    expect(reconcileEob(pb, pe!)[0]).toMatchObject({ kind: "balance_billing", amountMinor: 31000 });
  });
});

describe("duplicate codes and units", () => {
  const d = "2026-11-02";
  it("flags the same code twice on one date without a repeat modifier", () => {
    const r = duplicateAndUnitChecks(bill([line({ id: "a", code: "85025", serviceDate: d, amountMinor: 3000 }), line({ id: "b", code: "85025", serviceDate: d, amountMinor: 3000 })]));
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ kind: "duplicate_code", amountMinor: 3000, lineIds: ["b"] });
    expect(r[0].proof[1]).toBe("Repeats without a modifier such as 76, 77, 91 or 59: 30.00 USD = 30.00 USD");
  });
  it("accepts a valid repeat modifier, another date, and laterality", () => {
    expect(duplicateAndUnitChecks(bill([line({ id: "a", code: "85025", serviceDate: d }), line({ id: "b", code: "85025", serviceDate: d, modifiers: ["91"] })]))).toEqual([]);
    expect(duplicateAndUnitChecks(bill([line({ id: "a", code: "85025", serviceDate: d }), line({ id: "b", code: "85025", serviceDate: "2026-11-03" })]))).toEqual([]);
    expect(duplicateAndUnitChecks(bill([line({ id: "a", code: "73721", serviceDate: d, modifiers: ["LT"] }), line({ id: "b", code: "73721", serviceDate: d, modifiers: ["RT"] })]))).toEqual([]);
  });
  it("flags more than one visit unit and big spikes, pricing the excess exactly", () => {
    const v = duplicateAndUnitChecks(bill([line({ id: "v", code: "99213", units: 2, amountMinor: 20001 })]))[0];
    expect(v).toMatchObject({ kind: "unit_inflation", amountMinor: 10000 }); // 20001 × 1 ÷ 2 = 10001 (half up) kept
    const s = duplicateAndUnitChecks(bill([line({ id: "s", code: "A4550", units: 40, amountMinor: 40000 })]))[0];
    expect(s.amountMinor).toBe(40000 - 24000);
    const h = Array.from({ length: 4 }, () => ({ code: "A4550", units: 2 }));
    expect(duplicateAndUnitChecks(bill([line({ id: "s", code: "A4550", units: 12, amountMinor: 12000 })]), h)[0].amountMinor).toBe(10000);
    expect(duplicateAndUnitChecks(bill([line({ id: "s", code: "A4550", units: 6, amountMinor: 6000 })]), h)).toEqual([]);
  });
});

describe("unbundling, time units, stay dates", () => {
  it("flags a test billed on top of the panel that includes it, and routine supplies with a procedure", () => {
    const r = unbundlingChecks(bill([line({ id: "p", code: "80053", serviceDate: "2026-11-02", amountMinor: 5000 }), line({ id: "t", code: "82947", serviceDate: "2026-11-02", amountMinor: 900 }), line({ id: "pr", code: "29881", description: "Knee arthroscopy", serviceDate: "2026-11-03", amountMinor: 300000 }), line({ id: "s", description: "Sterile drape supply kit", serviceDate: "2026-11-03", amountMinor: 4500 })]));
    expect(r.map((x) => [x.kind, x.amountMinor])).toEqual([["unbundled_panel", 900], ["unbundled_supply", 4500]]);
  });
  it("questions only the long unit when units differ in length, and never allows more than a day", () => {
    const b = bill([line({ id: "a", code: "97110", serviceDate: "2026-11-02", units: 2, unitMinutes: 15, amountMinor: 3000 }), line({ id: "b", code: "97530", serviceDate: "2026-11-02", units: 1, unitMinutes: 60, amountMinor: 8000 })], { documentedMinutes: { "2026-11-02": 30 } });
    const [f] = timeUnitChecks(b);
    expect(Object.keys(f.lineAmounts ?? {})).toEqual(["b"]);
    expect(timeUnitChecks(bill([line({ id: "a", serviceDate: "2026-11-02", units: 100, unitMinutes: 15 })], { documentedMinutes: { "2026-11-02": 1500 } })).length).toBe(1);
  });
  it("flags time billed beyond what was documented, whole units from the last line", () => {
    const b = bill([line({ id: "a", description: "Therapy", code: "97110", serviceDate: "2026-11-02", units: 3, unitMinutes: 15, amountMinor: 9000 }), line({ id: "b", description: "Infusion", code: "96365", serviceDate: "2026-11-02", units: 2, unitMinutes: 15, amountMinor: 6001 })], { documentedMinutes: { "2026-11-02": 30 } });
    // billed 75, documented 30 + 14 started = 44 → over by ceil(31/15) = 3 units: all 2 of b, then 1 of a
    const [f] = timeUnitChecks(b);
    expect(f.lineAmounts).toEqual({ b: 6001, a: 3000 });
    expect(f.amountMinor).toBe(9001);
    expect(timeUnitChecks(bill([line({ id: "a", serviceDate: "2026-11-02", units: 2, unitMinutes: 15 })], { documentedMinutes: { "2026-11-02": 30 } }))).toEqual([]);
    expect(timeUnitChecks(bill([line({ id: "a", serviceDate: "2026-11-02", units: 100, unitMinutes: 15 })]))[0].proof[1]).toMatch(/24 hours/);
  });
  it("flags charges after discharge or before admission, except the discharge visit itself", () => {
    const b = bill([line({ id: "a", serviceDate: "2026-11-07", amountMinor: 700 }), line({ id: "b", serviceDate: "2026-11-05", amountMinor: 500 }), line({ id: "c", serviceDate: "2026-11-08", code: "99238", description: "Discharge day management" }), line({ id: "d", serviceDate: "2026-11-01", amountMinor: 100 })], { admitDate: "2026-11-02", dischargeDate: "2026-11-06" });
    expect(stayDateChecks(b).map((x) => [x.kind, x.lineIds[0], x.amountMinor])).toEqual([["after_discharge", "a", 700], ["before_admission", "d", 100]]);
  });
  it("counts a line once when two checks hit it", () => {
    const r = runMedicalAudit(bill([line({ id: "a", code: "85025", serviceDate: "2026-11-09", amountMinor: 3000 }), line({ id: "b", code: "85025", serviceDate: "2026-11-09", amountMinor: 3000 })], { dischargeDate: "2026-11-06" }));
    expect(r.findings.map((x) => x.kind).sort()).toEqual(["after_discharge", "after_discharge", "duplicate_code"]);
    expect(r.linesMinor).toBe(6000); // a (after discharge) + b (counted once for both checks)
  });
});

describe("summary bills", () => {
  it("detects a bill with broad lines and no codes or dates", () => {
    const v = detectSummaryBill(bill([line({ id: "a", description: "Hospital services", amountMinor: 840000 }), line({ id: "b", description: "Pharmacy", amountMinor: 120000 })], { text: "Summary of charges" }));
    expect(v.vague).toBe(true);
    expect(v.reasons.length).toBeGreaterThanOrEqual(4);
  });
  it("never calls an itemised bill with codes vague, and needs more than one weak sign", () => {
    expect(detectSummaryBill(bill([line({ id: "a", description: "Hospital services", code: "99285" })])).vague).toBe(false);
    const many = bill(Array.from({ length: 6 }, (_, i) => line({ id: `l${i}`, description: `Item ${i}`, serviceDate: "2026-11-02" })));
    expect(detectSummaryBill(many).vague).toBe(false);
  });
});

describe("letters", () => {
  const ctx = { provider: "City Hospital", currency: "USD", today: "2026-12-15", patientName: "Jane Roe", accountRef: "ACCT-4455" };
  it("itemised-bill request lists the codes it wants and uses placeholders for PHI", () => {
    const t = itemizedBillRequest(ctx);
    expect(t).toMatch(/CPT, HCPCS or revenue code/); expect(t).toMatch(/ICD-10/);
    expect(t).not.toContain("Jane"); expect(t).not.toContain("ACCT-4455");
    expect(t).toContain("[PATIENT NAME]");
    expect(itemizedBillRequest({ ...ctx, redact: false })).toContain("Jane Roe");
  });
  it("dispute letter carries each sum, never double counts, and masks names inside findings", () => {
    const r = runMedicalAudit(bill([line({ id: "a", code: "85025", description: "CBC for Jane Roe", serviceDate: "2026-11-02", amountMinor: 3000 }), line({ id: "b", code: "85025", description: "CBC for Jane Roe", serviceDate: "2026-11-02", amountMinor: 3000 })], { patientBalanceMinor: 10000 }), { lines: [{ id: "e", label: "CBC", billedMinor: 6000, allowedMinor: 4000, insurerPaidMinor: 3000, patientRespMinor: 1000 }] });
    const t = medicalDisputeLetter(r.findings, { ...ctx, phi: { names: ["Jane Roe"] } });
    expect(t).toContain("90.00 USD more than the EOB says you owe");
    expect(t).toContain("Itemized line charges disputed (each line counted once): 30.00 USD");
    expect(t).toContain("Amounts asked beyond the Explanation of Benefits: 90.00 USD");
    expect(t).not.toContain("Jane");
  });
  it("workpaper export masks free text and neutralises spreadsheet formulas", () => {
    const csv = medicalWorkpaperCsv([{ id: "x", kind: "duplicate_code", title: "=HYPERLINK(Jane Roe)", amountMinor: 1234, lineIds: [], proof: ["MRN: 5551212"] }], { currency: "USD", phi: { names: ["Jane Roe"] } });
    expect(csv).not.toContain("Jane"); expect(csv).not.toContain("5551212");
    expect(csv.split("\n")[1]).toContain("'=HYPERLINK([NAME])");
    expect(csv.split("\n")[1]).toContain(",12.34,");
  });
});

describe("coderabbit review fixes", () => {
  it("keeps the vault header safe from a record named meta", async () => {
    const { v } = vault();
    await v.create("a long enough passphrase 123");
    await expect(v.putBlob("meta", new Uint8Array([1]), "image/png")).rejects.toThrow(/reserved/);
    await expect(v.deleteBill("meta")).rejects.toThrow(/reserved/);
  });
  it("masks a profile name typed with combining accents", () => {
    expect(redactPhi("Patient Jos\u00e9 Garc\u00eda", { names: ["Jose\u0301 Garci\u0301a"] })).not.toMatch(/Garc/);
  });
  it("reports an EOB that does not add up without claiming an amount from it", () => {
    const b = bill([line({ id: "a", code: "99213", serviceDate: "2026-11-02", amountMinor: 10000 })], { patientBalanceMinor: 2000 });
    const out = reconcileEob(b, { lines: [{ id: "e1", label: "Visit", billedMinor: 10000, allowedMinor: 10000, insurerPaidMinor: 8000, patientRespMinor: 1000 }] } as never);
    expect(out.every((x) => x.kind === "eob_inconsistent")).toBe(true);
  });
});
