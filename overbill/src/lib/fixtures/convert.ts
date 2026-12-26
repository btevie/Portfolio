/** CORD and SROIE annotations to cases. Output stays in the gitignored folder: the images and their text are other people's. */
import type { Fixture } from "./schema";

/** "45,500" or "1.234,56" or "12.00" to cents, for a currency with `decimals` places. Null when it is not a plain figure. */
export function figure(raw: unknown, decimals: 0 | 2): number | null {
  const t = String(Array.isArray(raw) ? raw[0] : raw ?? "").replace(/[^\d.,-]/g, "");
  if (!/\d/.test(t)) return null;
  const negative = t.startsWith("-"), tail = decimals ? /[.,](\d{2})$/.exec(t) : null;
  const whole = (tail ? t.slice(0, tail.index) : t).replace(/\D/g, "");
  const v = Number(whole || "0") * 100 + Number(tail?.[1] ?? 0);
  return Number.isSafeInteger(v) ? (negative ? -v : v) : null;
}

interface Word { text: string; quad: { x1: number; y1: number; y3?: number } }
interface CordDoc { gt_parse?: CordParse; ground_truth?: string; valid_line?: { words: Word[] }[] }
interface CordParse { menu?: unknown; sub_total?: { tax_price?: unknown }; total?: { total_price?: unknown } }

/** Words on the same visual row, left to right, top to bottom. */
export function rowsOf(words: { text: string; x: number; y: number }[], slack = 12): string[] {
  const rows: { y: number; w: { text: string; x: number }[] }[] = [];
  for (const w of [...words].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const row = rows.find((r) => Math.abs(r.y - w.y) <= slack);
    if (row) row.w.push(w); else rows.push({ y: w.y, w: [w] });
  }
  return rows.map((r) => r.w.sort((a, b) => a.x - b.x).map((w) => w.text).join(" "));
}

const external = (id: string, source: "external:cord" | "external:sroie", license: string, currency: string, text: string, lines: number[] | null, tax: number | null, total: number): Fixture => ({
  id: id.toLowerCase().replace(/[^a-z0-9]+/g, "-"), source, license, currency, locale: "und", input: { kind: "ocr", text }, expectedSignedLineCents: lines, expectedTaxCents: tax, expectedTotalDueCents: total, expectedVendor: null, expectedDate: null, expectedCurrency: null,
  tags: ["external", "ocr-noise"], clean: false, status: "needs-review", reviewNote: "Converted from a third-party annotation; nobody has checked it against the image.",
});

/** CORD (Indonesian receipts, whole rupiah). Null when the annotation has no text or no total. */
export function fromCord(id: string, doc: CordDoc): Fixture | null {
  const full = doc.ground_truth ? (JSON.parse(doc.ground_truth) as CordDoc) : doc;
  const parse = full.gt_parse, total = figure(parse?.total?.total_price, 0);
  const words = (full.valid_line ?? []).flatMap((l) => l.words.map((w) => ({ text: w.text, x: w.quad.x1, y: w.quad.y1 })));
  if (total === null || !words.length) return null;
  const menu = (Array.isArray(parse?.menu) ? parse.menu : parse?.menu ? [parse.menu] : []) as { price?: unknown }[];
  const lines = menu.map((m) => figure(m.price, 0));
  return external(`cord-${id}`, "external:cord", "CC-BY-4.0 (check the dataset card for your copy)", "IDR", rowsOf(words).join("\n"), lines.length && lines.every((v) => v !== null) ? (lines as number[]) : null, figure(parse?.sub_total?.tax_price, 0), total);
}

/** SROIE: box rows "x1,y1,x2,y2,x3,y3,x4,y4,text" and a key file with the total. It states no line items. */
export function fromSroie(id: string, box: string, keys: { total?: string }, currency = "MYR"): Fixture | null {
  const total = figure(keys.total, 2);
  const words = box.split(/\r?\n/).flatMap((row) => { const p = row.split(","); return p.length >= 9 ? [{ x: Number(p[0]), y: Number(p[1]), text: p.slice(8).join(",") }] : []; });
  if (total === null || !words.length) return null;
  return external(`sroie-${id}`, "external:sroie", "no licence stated by the dataset: local evaluation only", currency, rowsOf(words).join("\n"), null, null, total);
}
