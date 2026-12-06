import { describe, expect, it } from "vitest";
import { summarisePiggy, setupLines, sinceLabel } from "./piggy-bank";
import { DEFAULT_WORKSPACE } from "./workspace";
import type { AppState } from "./types";

const inv = (id: string, vendorId: string, date: string, extra: Record<string, unknown> = {}) => ({ id, vendorId, date, source: "upload", lineItems: [{}, {}], ...extra });
const mk = (invoices: unknown[], recovery: unknown[] = []) => ({ invoices, recovery }) as unknown as AppState;

describe("piggy bank summary", () => {
  it("is empty for a fresh workspace", () => {
    expect(summarisePiggy(mk([]), DEFAULT_WORKSPACE).isEmpty).toBe(true);
  });
  it("counts only the person's own real bills", () => {
    const s = summarisePiggy(mk([
      inv("a", "v1", "2026-03-04"), inv("b", "v1", "2026-01-20"), inv("c", "v2", "2026-02-01"),
      inv("d", "v3", "2025-01-01", { source: "demo" }), inv("e", "v4", "2025-01-01", { extraction: "mock" }), inv("f", "v5", "2025-01-01", { isCredit: true }),
    ], [{ source: "upload", status: "open" }, { source: "demo", status: "open" }, { source: "upload", status: "dismissed" }]), DEFAULT_WORKSPACE);
    expect(s.savings).toEqual({ bills: 3, merchants: 2, charges: 6, disputes: 1, since: "2026-01" });
    expect(sinceLabel(s.savings.since)).toBe("January 2026");
  });
  it("reports saved setup without exposing the wording", () => {
    const ws = { ...DEFAULT_WORKSPACE, owlName: "Hoot", mood: "cheerful" as const, opener: "secret opener", signoff: "Cheers" };
    const s = summarisePiggy(mk([]), ws, { views: 2, goals: 1 });
    expect(s.hasSetup).toBe(true);
    expect(s.setup.wording).toBe(2);
    const text = setupLines(s.setup, ws).join("|");
    expect(text).toContain("Hoot");
    expect(text).not.toContain("secret opener");
    expect(text).toContain("2 saved views");
  });
  it("ignores bad extras", () => {
    expect(summarisePiggy(mk([]), DEFAULT_WORKSPACE, { views: -3, goals: Number.NaN }).setup).toMatchObject({ views: 0, goals: 0 });
  });
});
