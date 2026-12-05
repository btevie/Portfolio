import { describe, expect, it } from "vitest";
import { parseText } from "./parsers";

describe("parseText performance and key/value parsing", () => {
  it("does not backtrack quadratically on a long run of spaces", () => {
    const line = "a" + " ".repeat(50_000) + "b";
    const t0 = performance.now();
    try { parseText(line, "EUR"); } catch { /* no line items is expected */ }
    expect(performance.now() - t0).toBeLessThan(500);
  });

  it("still reads spaced and equals-sign key/value headers", () => {
    const e = parseText("Vendor : Acme Co\nInvoice = A-1\nDate: 2026-01-05\nWidget | 2 | 10.00 | 20.00\nTotal: 20.00", "EUR");
    expect(e.vendorName).toBe("Acme Co");
    expect(e.number).toBe("A-1");
  });

  it("does not backtrack on parentheses followed by a long run of spaces", async () => {
    const { absoluteAmounts } = await import("./credit");
    for (const text of ["(" + " ".repeat(20_000) + "x", "( -" + " ".repeat(20_000) + "x", "(" + "\t ".repeat(10_000) + "1"]) {
      const t0 = performance.now();
      absoluteAmounts(text);
      expect(performance.now() - t0).toBeLessThan(500);
    }
  });
});

import { auditInvoice } from "../audit/engine";
import { DEFAULT_CONFIG } from "../audit/types";
import { solveLineSubsetSum } from "../audit/reconcile-math";
import { createSeedState } from "../data/seed";
import { auditAll } from "../data/selectors";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Invoice, InvoiceLineItem } from "../types";

const line = (i: number, cents: number): InvoiceLineItem => ({ id: `l${i}`, description: `Item ${i}`, quantity: "1", unitPrice: (cents / 100).toFixed(2), total: (cents / 100).toFixed(2), kind: "item" });
const bigHistory = (invoices: number, lines: number): Invoice[] => {
  const base = createSeedState().invoices[0];
  return Array.from({ length: invoices }, (_, n) => {
    const items = Array.from({ length: lines }, (_, k) => line(k, 500 + ((n * 37 + k * 91) % 4000)));
    const sum = items.reduce((s, l) => s + Number(l.total), 0);
    const month = String((n % 12) + 1).padStart(2, "0");
    return { ...base, id: `p${n}`, vendorId: `v${n % 10}`, vendorName: `Vendor ${n % 10}`, number: `INV-${n}`, date: `20${15 + Math.floor(n / 12) % 10}-${month}-10`, dueDate: `20${15 + Math.floor(n / 12) % 10}-${month}-28`, lineItems: items, subtotal: sum.toFixed(2), taxAmount: "0.00", total: sum.toFixed(2), createdAt: n };
  });
};

describe("performance budgets", () => {
  it("audits a 500-invoice history of 50 lines each, cold, inside its budget (was ~16 s before indexing and caching)", () => {
    const invoices = bigHistory(500, 50);
    const ctx = { today: "2026-11-26", invoices, contractRates: [], vendor: undefined, config: DEFAULT_CONFIG };
    auditInvoice(invoices[0], ctx); // warm JIT
    const t0 = performance.now();
    for (const inv of invoices) auditInvoice(inv, ctx);
    const ms = performance.now() - t0;
    console.log(`audit 500x50 cold: ${ms.toFixed(0)} ms`);
    expect(ms).toBeLessThan(8000); // regression guard with headroom for slow CI machines; measured ~3.9 s on the dev laptop
  }, 20_000); // vitest's default 5 s timeout was tighter than this budget and flaked when the whole suite ran in parallel
  it("an unchanged state is never re-audited: the cached pass is effectively free", () => {
    const state = { ...createSeedState(), invoices: bigHistory(200, 20) };
    auditAll(state);
    const t0 = performance.now();
    for (let i = 0; i < 50; i++) auditAll({ ...state }); // new wrapper object, same invoices/vendors/settings (a tab switch or modal)
    const ms = performance.now() - t0;
    console.log(`auditAll x50 cached: ${ms.toFixed(2)} ms`);
    expect(ms).toBeLessThan(25);
  });
  it("subset-sum: 150 lines under 5 ms, a 200-line superbill at the 500,000-cent cap under 8 ms; larger targets are refused instantly", () => {
    const lines = Array.from({ length: 200 }, (_, i) => line(i, 1000 + ((i * 7919) % 90_000)));
    solveLineSubsetSum(lines.slice(0, 150), 250_000);
    let t0 = performance.now(); solveLineSubsetSum(lines.slice(0, 150), 250_000); const a = performance.now() - t0;
    t0 = performance.now(); solveLineSubsetSum(lines, 499_999); const b = performance.now() - t0;
    console.log(`subset-sum 150: ${a.toFixed(2)} ms, 200 lines @ cap: ${b.toFixed(2)} ms`);
    expect(a).toBeLessThan(5);
    expect(b).toBeLessThan(8);
    t0 = performance.now(); expect(solveLineSubsetSum(lines, 500_001)).toBeNull(); expect(performance.now() - t0).toBeLessThan(1);
  });
  it("still finds a real subset", () => {
    const l = [line(1, 1234), line(2, 2000), line(3, 766), line(4, 99_999)];
    const r = solveLineSubsetSum(l, 4000, 0);
    expect(r?.matchedCents).toBe(4000);
    expect(r?.items.map((x) => x.id).sort()).toEqual(["l1", "l2", "l3"]);
  });
});

describe("cold start: heavy readers stay out of the landing page and dashboard", () => {
  const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
  const files = (dir: string): string[] => readdirSync(join(process.cwd(), dir), { withFileTypes: true }).flatMap((d) => d.isDirectory() ? files(join(dir, d.name)) : /\.(ts|tsx)$/.test(d.name) && !/\.test\./.test(d.name) ? [join(dir, d.name)] : []);
  it("pdfjs-dist and tesseract.js are only ever loaded with await import()", () => {
    for (const f of files("src")) {
      const src = read(f);
      expect(src, f).not.toMatch(/^\s*import[^;\n]*from\s+["'](pdfjs-dist|tesseract\.js|pdf-parse)["']/m);
    }
  });
  it("the app shell, dashboard and landing page do not import the PDF, OCR or worker modules", () => {
    const shell = ["src/app/layout.tsx", "src/app/page.tsx", "src/components/app-shell.tsx", "src/components/dashboard.tsx", ...files("src/components/landing")];
    for (const f of shell) expect(read(f), f).not.toMatch(/extraction\/(pdf|ocr|parse-offthread|parse\.worker|index)["']|["']@\/lib\/extraction["']/);
  });
  it("extraction/index.ts loads the PDF and OCR readers lazily", () => {
    const src = read("src/lib/extraction/index.ts") + read("src/lib/extraction/pdf.ts") + read("src/lib/extraction/ocr.ts");
    expect(src).toMatch(/await import\("pdfjs-dist"\)/);
    expect(src).toMatch(/await import\("tesseract\.js"\)/);
  });
});
