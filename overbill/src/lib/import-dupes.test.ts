import { describe, expect, it } from "vitest";
import { invoice, line } from "./audit/eval/fixtures";
import { createSeedState } from "./data/seed";
import { actions, getSnapshotState, setRepository } from "./data/store";
import { bytesFingerprint, findImportDupe, textFingerprint, withResend } from "./import-dupes";
import { parseStoredState } from "./data/validate-state";
import { sha256Hex } from "./state-ledger";

const saved = invoice({ id: "saved", number: "INV-77", date: "2026-10-05", dueDate: "2026-11-04", lines: [line("Plan", "1", "100.00")], sourceSha256: "a".repeat(64) });

describe("duplicate upload and re-send detection", () => {
  it("recognises the very same file", () => {
    const again = invoice({ id: "again", number: "OTHER", vendorName: "Someone Else", date: "2027-01-01" });
    const hit = findImportDupe(again, [saved], "a".repeat(64));
    expect(hit?.kind).toBe("same-file");
    expect(hit?.canLink).toBe(true);
    expect(hit?.match.id).toBe("saved");
  });
  it("recognises the same file after it was linked once as a re-send", () => {
    const linked = withResend(saved, { on: "2026-10-09", sha256: "b".repeat(64) });
    expect(findImportDupe(invoice({ id: "x", number: "Q" }), [{ ...linked, sourceSha256: undefined }], "b".repeat(64))?.kind).toBe("same-file");
  });
  it("recognises a re-sent copy: same vendor, number and total, a few days apart", () => {
    const resent = invoice({ id: "r", number: "inv 77", date: "2026-10-08", lines: [line("Plan", "1", "100.00")] });
    const hit = findImportDupe(resent, [saved]);
    expect(hit?.kind).toBe("resend");
    expect(hit?.detail).toMatch(/3 days apart/);
    expect(hit?.canLink).toBe(true);
  });
  it("does not call next month's bill a repeat", () => {
    expect(findImportDupe(invoice({ id: "n", number: "INV-77", date: "2026-11-05" }), [saved])).toBeNull();
    expect(findImportDupe(invoice({ id: "n", number: "INV-78", date: "2026-10-05" }), [saved])).toBeNull();
  });
  it("flags the same number with a different total as a revision that can be linked, never as a re-sent copy", () => {
    const hit = findImportDupe(invoice({ id: "c", number: "INV-77", date: "2026-10-05", lines: [line("Plan", "1", "120.00")] }), [saved]);
    expect(hit?.kind).toBe("overlap");
    expect(hit?.canLink).toBe(true);
    expect(hit?.linkAs).toBe("revision");
    expect(hit?.incomingTotal).toBe("145.20");
    expect(hit?.detail).toMatch(/corrected version|misread/);
  });
  it("flags same vendor, total and date when a number is missing", () => {
    const hit = findImportDupe(invoice({ id: "u", number: "", date: "2026-10-05", lines: [line("Plan", "1", "100.00")] }), [saved]);
    expect(hit?.kind).toBe("overlap");
    expect(hit?.canLink).toBe(false); // with no number there is nothing to say it is the same bill: skip or keep
  });
  it("a repeat inside one drop is caught against the first copy once that is saved", () => {
    const first = invoice({ id: "first", number: "B-1", date: "2026-10-10", sourceSha256: "e".repeat(64), lines: [line("Plan", "1", "40.00")] });
    const second = invoice({ id: "second", number: "B-1", date: "2026-10-10", lines: [line("Plan", "1", "40.00")] });
    expect(findImportDupe(first, [saved])).toBeNull();
    expect(findImportDupe(second, [saved, first])?.match.id).toBe("first");
    expect(findImportDupe(second, [saved, first], "e".repeat(64))?.kind).toBe("same-file");
  });
  it("two unnumbered bills with different totals are not a repeat", () => {
    expect(findImportDupe(invoice({ id: "u", number: "", date: "2026-10-05", lines: [line("Plan", "1", "55.00")] }), [saved])).toBeNull();
  });
  it("ignores demo records, other vendors, other currencies, and credit notes against bills", () => {
    const same = { number: "INV-77", date: "2026-10-05", lines: [line("Plan", "1", "100.00")] };
    expect(findImportDupe(invoice({ id: "d", ...same }), [{ ...saved, source: "demo" }])).toBeNull();
    expect(findImportDupe(invoice({ id: "d", ...same, vendorName: "Other Co" }), [saved])).toBeNull();
    expect(findImportDupe(invoice({ id: "d", ...same, currency: "USD" }), [saved])).toBeNull();
    expect(findImportDupe(invoice({ id: "d", ...same, isCredit: true }), [saved])).toBeNull();
  });
  it("never matches a bill with itself", () => { expect(findImportDupe(saved, [saved], "a".repeat(64))).toBeNull(); });
  it("picks the closest of several matches, the same way every time", () => {
    const near = { ...saved, id: "near", date: "2026-10-07" };
    const far = { ...saved, id: "far", date: "2026-10-01" };
    const resent = invoice({ id: "r", number: "INV-77", date: "2026-10-06", lines: [line("Plan", "1", "100.00")] });
    expect(findImportDupe(resent, [far, near])?.match.id).toBe("near");
    expect(findImportDupe(resent, [near, far])?.match.id).toBe("near");
  });

  it("fingerprints text ignoring spacing and case, and files by their exact bytes", async () => {
    expect(textFingerprint("Invoice  77\nTotal 100")).toBe(textFingerprint("invoice 77 total 100"));
    expect(textFingerprint("Total 100")).not.toBe(textFingerprint("Total 101"));
    const bytes = new TextEncoder().encode("abc");
    expect(await bytesFingerprint(bytes.buffer as ArrayBuffer)).toBe(sha256Hex("abc"));
  });
  it("records a re-send once per file per day and keeps the list short", () => {
    const once = withResend(saved, { on: "2026-10-09", file: "a.pdf", sha256: "c".repeat(64) });
    expect(withResend(once, { on: "2026-10-09", file: "a.pdf", sha256: "c".repeat(64) })).toBe(once);
    let many = saved;
    for (let n = 0; n < 80; n++) many = withResend(many, { on: "2026-10-09", file: `f${n}.pdf` });
    expect(many.resends).toHaveLength(50);
  });

  it("linking adds a note to the saved bill and no second record, and survives save and reload", () => {
    const s = createSeedState();
    const real = { ...saved, source: "upload" as const };
    s.invoices = [...s.invoices, real];
    setRepository({ load: () => ({ state: s, dropped: 0 }), save: () => true, clear: () => {} });
    const before = getSnapshotState().invoices.length;
    actions.linkResend("saved", { on: "2026-10-09", file: "copy.pdf", sha256: "d".repeat(64) });
    const after = getSnapshotState();
    expect(after.invoices).toHaveLength(before);
    expect(after.invoices.find((i) => i.id === "saved")?.resends).toEqual([{ on: "2026-10-09", file: "copy.pdf", sha256: "d".repeat(64) }]);
    const back = parseStoredState(JSON.stringify(after))?.state.invoices.find((i) => i.id === "saved");
    expect(back?.resends).toHaveLength(1);
    expect(back?.sourceSha256).toBe("a".repeat(64));
  });
  it("drops a malformed fingerprint or re-send list when loading, and keeps the bill", () => {
    const s = createSeedState();
    s.invoices = [...s.invoices, { ...saved, source: "upload", sourceSha256: "nope", resends: [{ on: "not-a-date" }] as never }];
    const back = parseStoredState(JSON.stringify(s))?.state.invoices.find((i) => i.id === "saved");
    expect(back).toBeTruthy();
    expect(back?.sourceSha256).toBeUndefined();
    expect(back?.resends).toBeUndefined();
  });
  it("a revision link records the revised total as written, changes nothing else, and survives save and reload", () => {
    const s = createSeedState();
    s.invoices = [...s.invoices, { ...saved, source: "upload" as const }];
    setRepository({ load: () => ({ state: s, dropped: 0 }), save: () => true, clear: () => {} });
    const total = getSnapshotState().invoices.find((i) => i.id === "saved")!.total;
    actions.linkResend("saved", { on: "2026-10-09", file: "v2.pdf", sha256: "f".repeat(64), revisedTotal: "145.20" });
    const after = getSnapshotState().invoices.find((i) => i.id === "saved")!;
    expect(after.total).toBe(total);
    expect(after.resends).toEqual([{ on: "2026-10-09", file: "v2.pdf", sha256: "f".repeat(64), revisedTotal: "145.20" }]);
    const back = parseStoredState(JSON.stringify(getSnapshotState()))?.state.invoices.find((i) => i.id === "saved");
    expect(back?.resends?.[0].revisedTotal).toBe("145.20");
  });
  it("drops a re-send list whose revised total is not a plain decimal", () => {
    const s = createSeedState();
    s.invoices = [...s.invoices, { ...saved, source: "upload", resends: [{ on: "2026-10-09", revisedTotal: "1e9" }] as never }];
    expect(parseStoredState(JSON.stringify(s))?.state.invoices.find((i) => i.id === "saved")?.resends).toBeUndefined();
  });
});
