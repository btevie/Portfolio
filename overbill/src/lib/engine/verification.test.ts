import { describe, expect, it } from "vitest";
import { thresholdBunching } from "../quant/digits";
import { fuseHypotheses, type Hypothesis } from "../extraction/ocr-ensemble";
import { cleanOcrLines } from "../extraction/ocr-clean";
import { parseText } from "../extraction/parsers";
import { reviewReconcile } from "../extraction/reconcile";
import { pdfLinesToText } from "../extraction/pdf-layout";
import { matchItems, type MatchItem } from "./assign";
import { fuseReadings, type Reading } from "./belief";
import { checkTaxBuckets, readTaxBuckets, unreadTaxTable } from "./tax-buckets";

/** Seeded generator (mulberry32): a failure names its seed and repeats. */
const rng = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const int = (r: () => number, lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
const shuffle = <T,>(r: () => number, xs: T[]) => { const a = [...xs]; for (let i = a.length - 1; i > 0; i--) { const j = int(r, 0, i); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const SEEDS = Array.from({ length: 300 }, (_, i) => i + 1);

describe("belief fusion", () => {
  it("agrees when reads agree and asks when they contradict each other", () => {
    expect(fuseReadings([{ value: "1250", weight: 80 }, { value: "1250", weight: 70 }])).toMatchObject({ verdict: "agreed", value: "1250", conflict: BigInt(0) });
    expect(fuseReadings([{ value: "3750", weight: 90 }, { value: "3780", weight: 90 }])).toMatchObject({ verdict: "review", conflict: BigInt(81) });
    expect(fuseReadings([]).verdict).toBe("review");
  });
  it("only ever returns a value that was read, whatever the order", () => {
    for (const seed of SEEDS) {
      const r = rng(seed), reads: Reading[] = Array.from({ length: int(r, 1, 5) }, () => ({ value: String(int(r, 1, 3) * 100), weight: int(r, 1, 99) }));
      const a = fuseReadings(reads);
      expect(fuseReadings(shuffle(r, reads)), `seed ${seed}`).toEqual(a);
      expect(reads.map((x) => x.value)).toContain(a.value);
    }
  });
  it("more uncertainty never buys more confidence", () => {
    for (const seed of SEEDS) {
      const r = rng(seed), reads: Reading[] = Array.from({ length: int(r, 1, 4) }, () => ({ value: String(int(r, 1, 2)), weight: int(r, 1, 99) }));
      const before = fuseReadings(reads), dissent = fuseReadings([...reads, { value: "dissent", weight: int(r, 1, 99) }]);
      // A contradicting read never lowers the conflict, and never raises belief in what was already leading.
      expect(dissent.conflict, `seed ${seed}`).toBeGreaterThanOrEqual(before.conflict);
      if (dissent.value === before.value) expect(dissent.belief, `seed ${seed}`).toBeLessThanOrEqual(before.belief);
      // A weaker supporting read never raises belief in the value it supports.
      const at = reads.findIndex((x) => x.value === before.value);
      const weaker = fuseReadings(reads.map((x, i) => (i === at ? { ...x, weight: Math.floor(x.weight / 2) } : x)));
      if (weaker.value === before.value) expect(weaker.belief, `seed ${seed}`).toBeLessThanOrEqual(before.belief);
    }
  });
  it("routes a contradicted image row to the person and keeps a read figure", () => {
    const hyp = (label: string, rows: [string, string, number][]): Hypothesis => ({
      label, text: rows.map((x) => `${x[0]} ${x[1]}`).join("\n"),
      words: rows.flatMap(([a, b, conf], i) => [{ text: a, x0: 0, x1: 80, y0: i * 30, y1: i * 30 + 20, conf }, { text: b, x0: 300, x1: 360, y0: i * 30, y1: i * 30 + 20, conf }]),
    });
    const f = fuseHypotheses([hyp("A", [["Hosting", "37.80", 90], ["Total", "117.50", 92]]), hyp("B", [["Hosting", "37.50", 90], ["Total", "117.50", 92]])]);
    expect(f.disputed).toHaveLength(1);
    expect(f.text).toMatch(/37\.[58]0/);
    const agreeing = hyp("A", [["Seat", "10.00", 80], ["Seat", "12.00", 80]]);
    expect(fuseHypotheses([agreeing, { ...agreeing, label: "B" }]).disputed).toEqual([]);
  });
});

describe("minimum-cost matching", () => {
  const item = (id: string, minor: number, extra: Partial<MatchItem> = {}): MatchItem => ({ id, minor, ...extra });
  it("pairs as many equal amounts as the rules allow, not the first that comes", () => {
    const may = new Set(["a:x", "a:y", "b:x"]); // greedy would give x to a and leave b with nothing
    const m = matchItems([item("a", 500), item("b", 500)], [item("x", 500), item("y", 500)], (l, r) => may.has(`${l.id}:${r.id}`));
    expect(m.pairs.map((p) => `${p.left}:${p.right}`).sort()).toEqual(["a:y", "b:x"]);
  });
  it("reports splits, differences and leftovers", () => {
    const m = matchItems([item("bill", 10000), item("visit", 4000, { key: "99213" }), item("alone", 77)], [item("p1", 6000), item("p2", 4000), item("eob", 3500, { key: "99213" })], (l, r) => (l.key ?? "") === (r.key ?? ""));
    expect(m.splits).toEqual([{ side: "left", one: "bill", parts: ["p2", "p1"], ambiguous: false }]);
    expect(m.pairs).toEqual([{ left: "visit", right: "eob", diff: -500 }]);
    expect(m.unmatchedLeft).toEqual(["alone"]);
    expect(matchItems([item("t", 30)], [item("a", 10), item("b", 20), item("c", 15), item("d", 15)]).splits[0].ambiguous).toBe(true);
  });
  it("does not depend on row order, and uses no row twice", () => {
    for (const seed of SEEDS) {
      const r = rng(seed);
      const make = (p: string) => Array.from({ length: int(r, 0, 7) }, (_, i) => item(`${p}${i}`, int(r, 1, 6) * 500, r() < 0.5 ? { key: `k${int(r, 1, 2)}` } : {}));
      const L = make("l"), R = make("r"), a = matchItems(L, R);
      expect(matchItems(shuffle(r, L), shuffle(r, R)), `seed ${seed}`).toEqual(a);
      const lefts = [...a.pairs.map((p) => p.left), ...a.unmatchedLeft, ...a.splits.filter((s) => !s.ambiguous).flatMap((s) => (s.side === "left" ? [s.one] : s.parts))];
      expect(lefts.sort(), `seed ${seed}`).toEqual(L.map((x) => x.id).sort());
    }
  });
});

describe("tax buckets", () => {
  const table = "BTW 21% over 100,00 21,00\nBTW 9% over 50,00 4,50";
  const lines = [{ total: "60.00" }, { total: "30.00" }, { total: "40.00" }, { total: "20.00" }];
  const run = (text: string, l = lines, taxAmount = "25.50") => checkTaxBuckets(readTaxBuckets(text, "EUR", "eu"), l, { currency: "EUR", taxAmount });
  it("reads the printed table and finds the line split", () => {
    expect(readTaxBuckets(table, "EUR", "eu")).toEqual([{ rate: BigInt(900), base: BigInt(5000), tax: BigInt(450) }, { rate: BigInt(2100), base: BigInt(10000), tax: BigInt(2100) }]);
    expect(run(table).status).toBe("verified");
  });
  it("names what does not reconcile", () => {
    expect(run(table, [{ total: "60.00" }, { total: "30.01" }, { total: "40.00" }, { total: "20.00" }]).status).toBe("mismatch");
    expect(run(table, lines, "26.50").problems[0]).toContain("add up to EUR 25.50");
    expect(run("BTW 21% over 100,00 23,00\nBTW 9% over 50,00 4,50", lines, "27.50").status).toBe("mismatch");
  });
  it("ignores charges that only mention a percentage", () => {
    expect(readTaxBuckets("Service fee 10% on order 120,00 12,00\nKorting 5% 10,00 0,50", "EUR", "eu")).toEqual([]);
  });
  it("gives the same answer in any line order", () => {
    for (const seed of SEEDS.slice(0, 100)) {
      const r = rng(seed), l = Array.from({ length: int(r, 2, 10) }, () => ({ total: (int(r, 1, 40) * 0.25).toFixed(2) }));
      expect(run(table, shuffle(r, l)).status, `seed ${seed}`).toBe(run(table, l).status);
    }
  });
});

describe("parsed bills", () => {
  const rows = ["Hosting | 1 | 30.00 | 30.00", "Support | 2 | 10.00 | 20.00", "Domain | 1 | 12.50 | 12.50", "Backup | 1 | 7.25 | 7.25"];
  const bill = (order: string[]) => `Vendor: Northwind\nInvoice number: N-1\nInvoice date: 2026-10-03\n\n${order.join("\n")}\n\nTotal: 69.75`;
  it("reads the same figures when the rows are shuffled", () => {
    const want = parseText(bill(rows), "EUR"), key = (l: { description: string; total: string }) => `${l.description}=${l.total}`;
    for (const seed of SEEDS.slice(0, 40)) {
      const got = parseText(bill(shuffle(rng(seed), rows)), "EUR");
      expect([got.total, got.lines.map(key).sort(), got.lowConfidence], `seed ${seed}`).toEqual([want.total, want.lines.map(key).sort(), want.lowConfidence]);
    }
  });
});

describe("threshold bunching", () => {
  const spread = Array.from({ length: 120 }, (_, i) => (13 + i * 3.17).toFixed(2));
  it("stays silent on a small corpus and on an even spread", () => {
    expect(thresholdBunching(Array(40).fill("99.00"))).toEqual([]);
    expect(thresholdBunching(spread)).toEqual([]);
  });
  it("names a limit that amounts crowd under", () => {
    expect(thresholdBunching([...spread, ...Array(20).fill("995.00")]).map((b) => b.threshold)).toEqual([1000]);
  });
});

describe("tax table layouts", () => {
  const lines = [{ total: "100.00" }, { total: "50.00" }];
  const want = [{ rate: BigInt(900), base: BigInt(5000), tax: BigInt(450) }, { rate: BigInt(2100), base: BigInt(10000), tax: BigInt(2100) }];
  it.each([
    ["class names", "Hoog 21% 100,00 21,00\nLaag 9% 50,00 4,50"],
    ["no percent sign under a header", "BTW %  Grondslag  BTW\n21  100,00  21,00\n9  50,00  4,50"],
    ["German base and tax rows", "Nettobetrag 19%: 100,00\nMwSt 19%: 19,00\nNettobetrag 7%: 50,00\nMwSt 7%: 3,50"],
    ["excl. subtotals", "Subtotaal excl. BTW 21% 100,00\nBTW 21% 21,00\nSubtotaal excl. BTW 9% 50,00\nBTW 9% 4,50"],
  ])("%s", (name, text) => {
    const got = readTaxBuckets(text, "EUR", "eu");
    if (!name.startsWith("German")) expect(got).toEqual(want);
    expect(checkTaxBuckets(got, lines, { currency: "EUR" }).status).toBe("verified");
  });
  it("leaves alone what it cannot test", () => {
    const table = readTaxBuckets("BTW 21% over 100,00 21,00\nBTW 9% over 50,00 4,50", "EUR", "eu");
    expect(checkTaxBuckets(table, [{ total: "175.50" }], { currency: "EUR" }).status).toBe("unchecked");
    expect(checkTaxBuckets(table, [...lines, { total: "8.00", taxRate: "0" }], { currency: "EUR" }).status).toBe("unchecked");
    expect(checkTaxBuckets(table, lines, { currency: "EUR", fees: "5.00" }).status).toBe("unchecked");
  });
});

describe("matching long documents", () => {
  it("still pairs hundreds of rows", () => {
    const rows = (p: string) => Array.from({ length: 450 }, (_, i) => ({ id: `${p}${i}`, minor: 1000 + i * 7 }));
    expect(matchItems(rows("l"), rows("r")).pairs).toHaveLength(450);
  });
});

describe("a tax total printed under its rate rows", () => {
  const rows = ["Hosting plan  100.00", "Coffee beans  40.00", "BTW 21% over 100,00 21,00", "BTW 9% over 40,00 3,60", "Tax  24.60", "Total  164.60"];
  it("is not added a second time, pasted or read from a page", () => {
    const head = "Bakker Supplies\nInvoice number: B-902\nInvoice date: 2026-10-03\n";
    expect(parseText(head + rows.join("\n"), "EUR").taxAmount).toBe("24.60");
    expect(parseText(pdfLinesToText([...head.trim().split("\n"), ...rows]), "EUR", "ocr").taxAmount).toBe("24.60");
  });
});

describe("tax rows without taxable amounts", () => {
  const buckets = readTaxBuckets("BTW 21% 21,00\nBTW 9% 3,60", "EUR", "eu");
  const run = (totals: string[]) => checkTaxBuckets(buckets, totals.map((total) => ({ total })), { currency: "EUR", taxAmount: "24.60" }).status;
  it("checks them against the lines, before or including tax", () => {
    expect(run(["100.00", "40.00"])).toBe("verified");
    expect(run(["121.00", "43.60"])).toBe("verified");
    expect(run(["100.00", "55.00"])).toBe("mismatch");
  });
  it("reads whole amounts written with a dash, and says when a table could not be read", () => {
    expect(readTaxBuckets("BTW 21% over 100,- 21,-\nBTW 9% over 40,- 3,60", "EUR", "eu")).toHaveLength(2);
    const odd = "BTW 21% van het bedrag 100,00\nBTW 9% van het bedrag 40,00";
    expect(unreadTaxTable(odd, readTaxBuckets(odd, "EUR", "eu"))).toBe(true);
    expect(unreadTaxTable("Hosting (21% btw) 10,00\nCoffee (9% btw) 4,00", [])).toBe(false);
  });
});

describe("instalments", () => {
  it("finds a bill paid in five parts among few rows", () => {
    const rows = [10, 20, 30, 40, 55].map((n, i) => ({ id: `p${i}`, minor: n }));
    expect(matchItems([{ id: "bill", minor: 155 }], rows).splits).toMatchObject([{ one: "bill", ambiguous: false }]);
  });
});

describe("a photo that lost its total", () => {
  const head = "Bakker Supplies\nInvoice number: B-902\nInvoice date: 2026-10-03\n";
  it("never says the lines add up to a total it added up itself", () => {
    const r = parseText(`${head}Hosting plan | 1 | 100.00 | 100.00\nTax: 3,60`, "EUR", "ocr");
    expect([r.totalCalculated, reviewReconcile(r).status]).toEqual([true, "na"]);
    expect(reviewReconcile(r, "164.60").status).toBe("off");
    expect(parseText(`${head}Hosting plan 100.00\nTotal 100.00`, "EUR").totalCalculated).toBeUndefined();
  });
  it("keeps a tax row with a speck in front of it out of the charges", () => {
    expect(cleanOcrLines(["J BTW 21% over 100,00 21,00", "BV Tax advice 50,00"])).toEqual(["BTW 21% over 100,00 21,00", "BV Tax advice 50,00"]);
  });
});
