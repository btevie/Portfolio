import { afterEach, describe, expect, it, vi } from "vitest";
import { buildBundle, replayBundle } from "./audit/replay";
import { stepShift } from "./audit/step-shift";
import { findSameBill } from "./data/fingerprint";
import { localRepository } from "./data/repository";
import { isNewerSchema, migrate } from "./data/migrations";
import { createSeedState } from "./data/seed";
import { auditAll, today } from "./data/selectors";
import { isCloudModel } from "./extraction/model-name";
import { markSource } from "./extraction/source-marks";
import { prioritise } from "./payments/priority";
import { peerBenchmark } from "./quant/peers";
import { packSize, unitDrift } from "./quant/unit-drift";
import type { ExtractedInvoice } from "./extraction/types";
import type { Invoice, Vendor } from "./types";

let n = 0;
function bill(vendor: string, month: number, amount: number, description = "Plan", extra: Partial<Invoice> = {}): Invoice {
  const v = amount.toFixed(2), date = `2026-${String(month).padStart(2, "0")}-01`;
  return { id: `t${++n}`, vendorId: vendor, vendorName: vendor, number: `N${n}`, date, dueDate: date, currency: "EUR", lineItems: [{ id: `l${n}`, description, quantity: "1", unitPrice: v, total: v, kind: "item" }], subtotal: v, discounts: "0", fees: "0", taxAmount: "0", total: v, paymentStatus: "unpaid", source: "upload", createdAt: n, ...extra };
}
const series = (amounts: number[]) => amounts.map((a, i) => bill("Acme", i + 1, a));

describe("step shift", () => {
  it("dates a lasting step", () => {
    const list = series([100, 100, 100, 130, 130, 130]);
    expect(stepShift(list, "Acme", "EUR").shift).toMatchObject({ kind: "permanent", invoiceId: list[3].id, before: 100, after: 130 });
  });
  it("treats a one-off as a spike, not a step", () => {
    const r = stepShift(series([100, 100, 180, 100, 100, 100]), "Acme", "EUR");
    expect(r.shift).toBeNull();
    expect(r.spikes).toHaveLength(1);
  });
  it("refuses short histories", () => expect(stepShift(series([100, 130]), "Acme", "EUR").enough).toBe(false));
});

describe("unit drift", () => {
  it("catches a smaller pack at the same price", () => {
    expect(unitDrift([bill("Acme", 1, 50, "Storage 1,000 GB"), bill("Acme", 2, 50, "Storage 800 GB")], "Acme", "EUR")[0]).toMatchObject({ kind: "shrink", unit: "gb" });
  });
  it("keeps leading-zero decimals and thousands apart", () => {
    expect(packSize("Syrup 0.125 l").size).toBe(125);
    expect(packSize("Storage 1,000 GB").size).toBe(1000);
    expect(packSize("Water 2,5 l").size).toBe(2500);
  });
  it("converts TB to GB", () => expect(packSize("Storage 1 TB").size).toBe(1000));
});

describe("peers", () => {
  const vendors: Vendor[] = ["A", "B", "C"].map((id) => ({ id, name: id, category: "Software", billing: "fixed", monitoring: { enabled: true, notify: true } }));
  it("flags a high unit price only with enough peers", () => {
    const list = [bill("A", 1, 100, "Seat"), bill("B", 1, 50, "Seat"), bill("C", 1, 60, "Seat")];
    expect(peerBenchmark(list, vendors, "A", "EUR").rows.some((r) => r.high && r.metric.startsWith("Unit price"))).toBe(true);
    expect(peerBenchmark(list.slice(0, 2), vendors, "A", "EUR").enough).toBe(false);
  });
});

describe("same bill", () => {
  it("ignores case, punctuation and number labels but not amounts", () => {
    const a = bill("Acme B.V.", 1, 10, "Cloud - Plan", { number: "INV-0042" });
    const b = { ...a, id: "other", vendorName: "acme", number: "42", lineItems: [{ ...a.lineItems[0], description: "cloud plan", total: "10" }] };
    expect(findSameBill(b, [a])).toBe(a);
    expect(findSameBill({ ...b, total: "11" }, [a])).toBeUndefined();
    expect(findSameBill({ ...b, taxRate: "21" }, [a])).toBeUndefined();
  });
});

describe("schema", () => {
  it("runs each step in order", () => expect(migrate({ version: 1, a: 1 }, 3, { 1: (x) => ({ ...x, b: 2 }), 2: (x) => ({ ...x, c: 3 }) })).toEqual({ version: 3, a: 1, b: 2, c: 3 }));
  it("never downgrades newer data", () => {
    expect(migrate({ version: 9 })).toBeNull();
    expect(isNewerSchema('{"version":9}')).toBe(true);
  });
});

describe("saved data protection", () => {
  const stub = (data: Map<string, string>, full: () => boolean) => vi.stubGlobal("window", { localStorage: { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { if (full()) throw new Error("full"); data.set(k, v); }, removeItem: (k: string) => void data.delete(k) } });
  afterEach(() => vi.unstubAllGlobals());
  it("never writes over data from a newer version, even if it appeared after loading", () => {
    const data = new Map<string, string>();
    stub(data, () => false);
    localRepository.clear();
    data.set("overbill:v1", '{"version":9}');
    expect(localRepository.save(createSeedState())).toBe(false);
    expect(data.get("overbill:v1")).toBe('{"version":9}');
  });
  it("keeps unreadable data until a copy of it exists", () => {
    const data = new Map([["overbill:v1", "broken"]]);
    let full = true;
    stub(data, () => full);
    expect(localRepository.load()).toBeNull();
    expect(localRepository.save(createSeedState())).toBe(false);
    expect(data.get("overbill:v1")).toBe("broken");
    full = false;
    expect(localRepository.save(createSeedState())).toBe(true);
    expect(data.get("overbill:corrupt")).toBe("broken");
    localRepository.clear();
  });
});

describe("priority and replay", () => {
  it("ranks the seeded bills, highest score first", () => {
    const s = createSeedState(), rows = prioritise(s, auditAll(s), today());
    expect(rows.length).toBeGreaterThan(0);
    expect([...rows].sort((a, b) => b.score - a.score).map((r) => r.score)).toEqual(rows.map((r) => r.score));
  });
  it("reproduces findings from a bundle and detects edits", async () => {
    const s = createSeedState(), audits = auditAll(s);
    const id = s.invoices.find((i) => audits[i.id].findings.length)!.id;
    const b = (await buildBundle(s, id))!;
    expect(await replayBundle(s, b)).toEqual({ intact: true, reproduced: true });
    expect((await replayBundle(s, { ...b, note: "edited" })).intact).toBe(false);
  });
});

describe("cloud models", () => {
  it("are recognised by name", () => {
    expect(["gpt-oss:120b-cloud", "qwen3:cloud"].every(isCloudModel)).toBe(true);
    expect(["llama3.2", "mistral:7b", "cloudy:7b"].some(isCloudModel)).toBe(false);
  });
});

describe("source marks", () => {
  it("skips negative amounts and survives an impossible month", () => {
    const e = { vendorName: "", number: "", date: "2026-13-01", dueDate: "", currency: "EUR", lines: [], subtotal: "0", discounts: "0", fees: "0", taxAmount: "0", total: "12.50", lowConfidence: [], method: "text" } as ExtractedInvoice;
    expect(markSource("Credit -12.50, due 12.50", e).segments.filter((s) => s.field).map((s) => s.text)).toEqual(["12.50"]);
    expect(markSource("Credit -€12.50", e).segments.some((s) => s.field)).toBe(false);
  });
  it("marks figures written in local formats", () => {
    const e = { vendorName: "Acme", number: "42", date: "2026-03-05", dueDate: "", currency: "EUR", lines: [], subtotal: "1234.50", discounts: "0", fees: "0", taxAmount: "0", total: "1234.50", lowConfidence: ["total"], method: "text" } as ExtractedInvoice;
    const r = markSource("Acme invoice 42, 5 March 2026. Total EUR 1.234,50", e);
    expect(r.segments.filter((s) => s.field).map((s) => s.text)).toEqual(["Acme", "42", "5 March 2026", "1.234,50"]);
    expect(r.missing).toEqual([]);
  });
});
