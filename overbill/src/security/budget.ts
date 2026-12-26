/**
 * Hard resource budgets for anything read from a file. Each check is a plain comparison done before the expensive work starts, and
 * each returns a reason to show the person, never throws on valid input and never allocates more than the limit.
 */
export const BUDGET = {
  bytes: 25 * 1024 * 1024,
  textChars: 2_000_000,
  depth: 32,
  items: 100_000,
  csvRows: 50_000,
  csvColumns: 200,
  mimeParts: 300,
  attachments: 100,
} as const;
export type BudgetName = keyof typeof BUDGET;
export interface BudgetFail { ok: false; limit: BudgetName; reason: string }
export type BudgetResult = { ok: true } | BudgetFail;
const fail = (limit: BudgetName, reason: string): BudgetFail => ({ ok: false, limit, reason });
const LABEL: Record<BudgetName, string> = { bytes: "is larger than 25 MB", textChars: "holds too much text", depth: "is nested too deeply", items: "holds too many items", csvRows: "has too many rows", csvColumns: "has too many columns", mimeParts: "has too many parts", attachments: "has too many attachments" };

export function within(name: BudgetName, value: number, what = "This file"): BudgetResult {
  return Number.isFinite(value) && value <= BUDGET[name] ? { ok: true } : fail(name, `${what} ${LABEL[name]} (limit ${BUDGET[name].toLocaleString("en-GB")}), so it was not opened.`);
}

/** Deepest nesting and node count of parsed JSON, walked iteratively and stopping the moment a limit is crossed (no recursion to overflow). */
export function jsonShape(value: unknown, maxDepth: number = BUDGET.depth, maxItems: number = BUDGET.items): BudgetResult & { depth: number; items: number } {
  let depth = 0, items = 0;
  const stack: [unknown, number][] = [[value, 1]];
  while (stack.length) {
    const [v, d] = stack.pop()!;
    if (v === null || typeof v !== "object") continue;
    depth = Math.max(depth, d);
    if (d > maxDepth) return { ...fail("depth", `This file ${LABEL.depth} (limit ${maxDepth}), so it was not opened.`), depth, items };
    for (const x of Array.isArray(v) ? v : Object.values(v)) {
      if (++items > maxItems) return { ...fail("items", `This file ${LABEL.items} (limit ${maxItems.toLocaleString("en-GB")}), so it was not opened.`), depth, items };
      stack.push([x, d + 1]);
    }
  }
  return { ok: true, depth, items };
}

/** Nesting of brackets and tags in raw text, counted without parsing: a cheap guard to run before JSON.parse or an XML read. */
export function bracketDepth(text: string, maxDepth: number = BUDGET.depth): BudgetResult & { depth: number } {
  let d = 0, max = 0, inStr = false, esc = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (inStr) { if (esc) esc = false; else if (c === 92) esc = true; else if (c === 34) inStr = false; continue; }
    if (c === 34) inStr = true;
    else if (c === 123 || c === 91) { if (++d > max) max = d; if (max > maxDepth) return { ...fail("depth", `This file ${LABEL.depth} (limit ${maxDepth}), so it was not opened.`), depth: max }; }
    else if (c === 125 || c === 93) d = Math.max(0, d - 1);
  }
  return { ok: true, depth: max };
}

/** XML or HTML tag nesting, from the raw text. Self-closing and void tags do not nest. */
export function tagDepth(text: string, maxDepth: number = BUDGET.depth): BudgetResult & { depth: number } {
  let d = 0, max = 0;
  const re = /<(\/?)([A-Za-z][\w:-]*)[^<>]{0,500}?(\/?)>/g;
  const VOID = /^(br|hr|img|input|meta|link|area|base|col|embed|source|track|wbr)$/i;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m[3] || VOID.test(m[2])) continue;
    if (m[1]) d = Math.max(0, d - 1); else if (++d > max) { max = d; if (max > maxDepth) return { ...fail("depth", `This file ${LABEL.depth} (limit ${maxDepth}), so it was not opened.`), depth: max }; }
  }
  return { ok: true, depth: max };
}

/** A CSV/text table's size from its lines, before it is split into cells. */
export function tableShape(text: string): BudgetResult {
  let rows = 0, at = -1;
  while ((at = text.indexOf("\n", at + 1)) !== -1) if (++rows > BUDGET.csvRows) return fail("csvRows", `This file ${LABEL.csvRows} (limit ${BUDGET.csvRows.toLocaleString("en-GB")}), so it was not opened.`);
  const head = text.slice(0, Math.max(0, text.indexOf("\n")) || text.length).slice(0, 20_000);
  const cols = Math.max(head.split(",").length, head.split(";").length, head.split("\t").length);
  return cols > BUDGET.csvColumns ? fail("csvColumns", `This file ${LABEL.csvColumns} (limit ${BUDGET.csvColumns}), so it was not opened.`) : { ok: true };
}
