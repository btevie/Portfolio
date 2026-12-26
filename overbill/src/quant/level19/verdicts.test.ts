/** Level 19: every quant adapter the screens read, fed histories built to break statistics. Nothing may come back NaN or Infinity. */
import { describe, expect, it } from "vitest";
import { invoice, line } from "@/lib/audit/eval/fixtures";
import type { AppState, AuditFinding, Invoice } from "@/lib/types";
import * as one from "@/quant/frontier";
import * as two from "@/quant/frontier2";
import * as three from "@/quant/frontier3";
import * as four from "@/quant/frontier4";
import { auditLevels } from "@/quant/levels";
import * as five from "@/quant/levels58";
import * as sixteen from "@/quant/levels16to18";
import { statementDrift } from "@/quant/frontier5";
import { allFinite } from "./stable";

const day = (k: number) => new Date(Date.UTC(2025, 0, 1 + k)).toISOString().slice(0, 10);
const bills = (n: number, price: (k: number) => string, gap = 30, qty = "1"): Invoice[] =>
  Array.from({ length: n }, (_, k) => invoice({ date: day(k * gap), createdAt: k + 1, lines: [line("Plan", qty, price(k)), line("Service fee", "1", price(k), { kind: "fee" })] }));

const HISTORIES: Record<string, Invoice[]> = {
  single: bills(1, () => "100.00"),
  pair: bills(2, () => "100.00"),
  identical: bills(24, () => "100.00"),
  allZero: bills(20, () => "0.00"),
  zeroThenOne: bills(20, (k) => (k === 19 ? "100.00" : "0.00")),
  oneThenZero: bills(20, (k) => (k === 19 ? "0.00" : "100.00")),
  sameDay: bills(20, (k) => `${100 + k}.00`, 0),
  oneCent: bills(20, () => "0.01"),
  huge: bills(20, (k) => `${9_000_000_000 + k}.00`),
  wild: bills(24, (k) => (k % 2 ? "0.01" : "999999.99")),
  noLines: Array.from({ length: 10 }, (_, k) => invoice({ date: day(k * 30), createdAt: k + 1, lines: [] })),
};

/** A dimension-0 persistence class that never dies is infinite by definition. */
const ALLOW = new Set(["death"]);

function adapters(all: Invoice[]): [string, () => unknown][] {
  const inv = all[all.length - 1];
  const state = { invoices: all, recovery: [], vendors: [{ id: inv.vendorId, name: inv.vendorName }] } as unknown as AppState;
  const open: AuditFinding[] = [];
  const today = day(900);
  return [
    ["drift", () => one.drift(inv, all)], ["wealth", () => one.wealth(inv, all)], ["stopping", () => one.stopping(inv, state, open, today)],
    ["ledgerShape", () => one.ledgerShape(inv, state)?.hodge], ["geometry", () => one.geometry(inv, all)], ["topology", () => one.topology(inv, all, 150)],
    ["pathShape", () => two.pathShape(inv, all)], ["conformalBand", () => two.conformalBand(inv, all)], ["stressBound", () => two.stressBound(inv, all)],
    ["lineLeakage", () => two.lineLeakage(inv, all)], ["kernelShift", () => two.kernelShift(inv, state)], ["sensitivity", () => two.sensitivity(inv, all)],
    ["sparseSupport", () => three.sparseSupport(inv, all)], ["feeCascade", () => three.feeCascade(inv, state)], ["jointTail", () => three.jointTail(inv, all)],
    ["hiddenRate", () => three.hiddenRate(inv, all)], ["vendorGraph", () => three.vendorGraph(inv, all)],
    ["billingSpectrum", () => four.billingSpectrum(inv, all)], ["billingFlow", () => four.billingFlow(inv, all)], ["priceRoughness", () => four.priceRoughness(inv, all)],
    ["holdPolicy", () => four.holdPolicy(inv, state, open, today)], ["billingRegimes", () => four.billingRegimes(inv, all)], ["tailDiscrepancy", () => four.tailDiscrepancy(inv, all)],
    ["auditLevels", () => auditLevels(inv, all)],
    ["inference", () => five.inference(inv, all)], ["timeSeries", () => five.timeSeries(inv, all)], ["obligations", () => five.obligations(inv, all)],
    ["tailAndForensics", () => five.tailAndForensics(inv, all)], ["regimeAndRecovery", () => five.regimeAndRecovery(inv, state, open, today)],
    ["cadenceRead", () => sixteen.cadenceRead(inv, all)], ["aliasRead", () => sixteen.aliasRead(inv, all, 5)], ["digitRead", () => sixteen.digitRead(inv, all)],
    ["statementDrift", () => statementDrift(inv, all)],
  ];
}

describe("level 19: degenerate histories", () => {
  for (const [name, all] of Object.entries(HISTORIES)) {
    it(`${name}: every adapter returns finite figures or nothing`, () => {
      const bad = adapters(all).flatMap(([id, run]) => {
        try { return allFinite(run(), ALLOW) ? [] : [`${id}: non-finite`]; } catch (e) { return [`${id}: threw ${(e as Error).message}`]; }
      });
      expect(bad).toEqual([]);
    }, 60_000);
  }
});
