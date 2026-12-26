/**
 * Money is decimal strings and Decimal or bigint, never a float. This reads the source of every folder that handles amounts and counts the
 * ways a float can sneak in. `parseFloat` is banned outright. `Number(` and `.toNumber()` are allowed only where the figure is a statistic
 * or a count, so their number may only go down: adding one means arguing for it here, in the open, and not in a code review that misses it.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "..");
const MONEY_PATHS = ["audit/rules", "audit/money.ts", "engine", "ledger", "ap", "money", "credits.ts", "bill-ops.ts", "pro", "payments", "split.ts"];

function files(p: string): string[] {
  const full = path.join(ROOT, p);
  const st = statSync(full);
  if (st.isFile()) return [full];
  return readdirSync(full).flatMap((n) => files(path.join(p, n))).filter((f) => /\.ts$/.test(f) && !/\.test\.ts$/.test(f));
}
const count = (re: RegExp) => MONEY_PATHS.flatMap(files).reduce((n, f) => n + (readFileSync(f, "utf8").match(re) ?? []).length, 0);

/** The numbers on the day this rule began. Lower them when you remove one; never raise them. */
const CEILING = { numberCalls: 26, toNumberCalls: 10 };

describe("no floating-point money", () => {
  it("never uses parseFloat in code that handles amounts", () => { expect(count(/parseFloat\(/g)).toBe(0); });
  it("does not add Number( conversions", () => { expect(count(/(^|[^a-zA-Z.])Number\(/gm)).toBeLessThanOrEqual(CEILING.numberCalls); });
  it("does not add .toNumber() conversions", () => { expect(count(/\.toNumber\(\)/g)).toBeLessThanOrEqual(CEILING.toNumberCalls); });
  it("never does arithmetic on a parsed amount with a bare operator in the audit rules", () => {
    const bad = files("audit/rules").filter((f) => /\bparseFloat\b|\bNumber\((?:inv|invoice|l|line|f)\.(?:total|amount|subtotal|taxAmount|unitPrice)/.test(readFileSync(f, "utf8")));
    expect(bad).toEqual([]);
  });
});
