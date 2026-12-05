import { describe, expect, it } from "vitest";
import { applyEdit, carryEdits } from "./bill-ops";
import { createSeedState } from "./data/seed";
import { isInstalled, readTags, runsRemotely } from "./extraction/model-name";
import { reconcile } from "./quant/reconcile";
import type { Invoice } from "./types";

const bill = (p: Partial<Invoice> = {}): Invoice => ({ ...createSeedState().invoices[0], id: "a", vendorName: "Acme Labs", number: "INV-100", currency: "EUR", total: "50.00", paymentStatus: "unpaid", extraction: "text", isCredit: false, edits: undefined, ...p });
const line = (id: string, price: string) => ({ id, description: "Exam", quantity: "1", unitPrice: price, total: price, kind: "item" as const });

describe("installed models", () => {
  it("sends nothing when the list cannot be read", async () => {
    await expect(readTags(new Response("{}", { status: 503 }))).rejects.toThrow(/nothing was sent/);
    await expect(readTags(new Response("{}"))).rejects.toThrow(/nothing was sent/);
    await expect(readTags(new Response('{"models":[]}'))).resolves.toEqual([]);
  });
  it("recognises other spellings of a remote copy", () => {
    const tags = [{ name: "audit:latest", remote_host: "https://ollama.com" }];
    for (const n of ["audit", "AUDIT", "library/audit:latest", "registry.ollama.ai/library/Audit"]) expect(runsRemotely(n, tags)).toBe(true);
    expect(isInstalled("mistral:7b", tags)).toBe(false);
    expect(isInstalled("llama3.2", [{ name: "llama3.2:latest" }])).toBe(true);
  });
});

describe("carrying corrections", () => {
  it("keeps the marker when the newer read already matches", () => {
    const older = applyEdit(bill(), "total", "60.00", "2026-12-05");
    const out = carryEdits(older, bill({ id: "b", total: "60.00" }));
    expect(out.edits?.total).toMatchObject({ from: "50.00", to: "60.00" });
  });
  it("follows a repeated line that moved", () => {
    const older = applyEdit(bill({ lineItems: [line("o1", "10.00"), line("o2", "20.00")] }), "line:o2:unitPrice", "18.00", "2026-12-05");
    const out = carryEdits(older, bill({ id: "b", lineItems: [line("n2", "20.00"), line("n1", "10.00")] }));
    expect(out.lineItems.map((l) => l.unitPrice)).toEqual(["18.00", "10.00"]);
  });
});

describe("shared name words", () => {
  const debit = (description: string) => [{ date: "2026-12-01", description, amount: "50.00", line: 2 }];
  it("does not match a different company, and still matches the right one", () => {
    expect(reconcile(debit("ACME LOGISTICS INV-100"), [bill()])).toEqual([]);
    expect(reconcile(debit("ACME LABS INV-100"), [bill()]).length).toBeGreaterThan(0);
    expect(reconcile(debit("ACME INV-100"), [bill()]).length).toBeGreaterThan(0);
  });
});
