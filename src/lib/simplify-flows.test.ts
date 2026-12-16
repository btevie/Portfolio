import { describe, expect, it } from "vitest";
import { invoice, line } from "./audit/eval/fixtures";
import type { AuditResult } from "./audit/types";
import { createSeedState } from "./data/seed";
import { actions, getSnapshotState } from "./data/store";
import { dropMessage, routeDrop } from "./drop-route";
import { nextStep, rankFindings } from "./findings-queue";
import { neighbourIndex } from "./inline-nav";
import type { AppState, AuditFinding } from "./types";

describe("paste and drop routing", () => {
  it("names a pasted insurer statement, bank rows and bill text without asking", () => {
    expect(routeDrop([], "Explanation of Benefits\nPlan paid $120.00\nPatient responsibility $30.00")).toBe("medical");
    expect(routeDrop([], "Date,Description,Amount\n2026-01-02,Coffee,3.50\n2026-01-03,Rent,900.00")).toBe("statement");
    expect(routeDrop([], "Invoice 1042\nTotal due $90.00\nDue date 2026-02-01")).toBe("invoice");
  });
  it("routes files by name and leaves mixed drops to the reader", () => {
    expect(routeDrop([{ name: "EOB-march.pdf" }], "")).toBe("medical");
    expect(routeDrop([{ name: "bank-statement.csv" }], "")).toBe("statement");
    expect(routeDrop([{ name: "screenshot.png" }], "")).toBe("invoice");
    expect(routeDrop([{ name: "eob.pdf" }, { name: "water.pdf" }], "")).toBe("invoice");
  });
  it("says in one line what it is doing", () => {
    expect(dropMessage("medical", 2)).toBe("Checking 2 files as a medical bill. It stays on this device.");
    expect(dropMessage("invoice", 0)).toContain("what you pasted");
  });
});

describe("focused findings queue", () => {
  const inv = invoice({ id: "a", currency: "EUR", lines: [line("Plan", "1", "10.00")] });
  const F = (key: string, amount: string): AuditFinding => ({ id: `a:${key}`, invoiceId: "a", ruleId: "price_history", classification: "REVIEW_NEEDED", severity: "medium", title: key, explanation: "", expected: "", actual: "", difference: "", evidence: [], confidence: "high", confidenceReason: "", uncertainty: "", recommendedAction: "", amountAtRisk: amount });
  const audits = { a: { invoiceId: "a", findings: [F("new", "5.00"), F("ok", "9.00")] } as unknown as AuditResult };
  const state = { ...createSeedState(), invoices: [inv], vendors: [], recovery: [], decisions: { "a:ok": "confirmed" } } as AppState;
  it("tucks approved findings away unless asked, and keeps them in the default list for existing callers", () => {
    expect(rankFindings(state, audits, "decide", true)[0].items.map((i) => i.finding.title)).toEqual(["new"]);
    expect(rankFindings(state, audits, "decide")[0].items.map((i) => i.finding.title)).toEqual(["ok", "new"]);
    expect(rankFindings(state, audits, "all", true)[0].items).toHaveLength(2); // only Decide now tucks
  });
  it("offers exactly one next step per finding", () => {
    expect(nextStep({ decision: "open", hasCase: false })).toEqual({ kind: "approve", label: "Approve" });
    expect(nextStep({ decision: "held", hasCase: false }).label).toBe("Review");
    expect(nextStep({ decision: "confirmed", hasCase: false }).label).toBe("Start dispute");
    expect(nextStep({ decision: "confirmed", hasCase: true }).label).toBe("Open dispute");
  });
});

describe("keyboard editing", () => {
  it("moves to the neighbouring figure and never wraps", () => {
    expect(neighbourIndex(1, 4, 1)).toBe(2);
    expect(neighbourIndex(1, 4, -1)).toBe(0);
    expect(neighbourIndex(3, 4, 1)).toBe(-1);
    expect(neighbourIndex(0, 4, -1)).toBe(-1);
    expect(neighbourIndex(-1, 4, 1)).toBe(-1);
  });
});

describe("undo on destructive and bulk changes", () => {
  it("offers Undo after a bulk tag change and puts the tags back", () => {
    const g = globalThis as { window?: unknown };
    const had = g.window;
    const target = new EventTarget();
    let offered: { label: string; restore: () => void } | null = null;
    target.addEventListener("overbill:undo", (e) => { offered = (e as CustomEvent<{ label: string; restore: () => void }>).detail; });
    g.window = target;
    try {
      const id = getSnapshotState().invoices.find((i) => !i.isCredit)!.id;
      actions.editTags([id], ["zz-undo"]);
      offered = null;
      const n = actions.editTags([id], [], ["zz-undo"]);
      expect(n).toBe(1);
      expect(offered).not.toBeNull();
      expect(getSnapshotState().ap?.tags?.[id]).toBeUndefined();
      offered!.restore();
      expect(getSnapshotState().ap?.tags?.[id]).toContain("zz-undo");
    } finally { g.window = had; }
  });
});
