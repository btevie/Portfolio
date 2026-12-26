/**
 * The lowest amount you can defend and the highest you could claim on one bill, each tied to the rule, the lines and the places in the
 * source it was read from. Floor: what you confirmed, plus sure errors proven by the bill's own figures. Upper: everything still open.
 * Exact minor units. Nothing is approved or changed here.
 */
import { dedupedAmountAtRisk, findingNamesLine } from "../audit/engine";
import type { DisputeInterval } from "../engine/shadow-ledger";
import { fromMinor, toMinor } from "../engine/minor";
import { canonical, sha256Hex } from "../state-ledger";
import type { AuditFinding, FindingDecision, Invoice, ProofField } from "../types";

export interface SpanRef { field: ProofField; start: number; end: number; page?: number; text?: string }
export interface BoundLine { line: number; spans: SpanRef[] }
export interface BoundItem { findingId: string; rule: string; amountMinor: string; inFloor: boolean; lines: BoundLine[]; sha256: string }
export interface DisputeBounds {
  currency: string;
  floorMinor: string;
  upperMinor: string;
  /** False when a figure on the bill is in doubt with no candidate reading: the upper figure is not a true ceiling. */
  bounded: boolean;
  notes: string[];
  sourceSha256?: string;
  items: BoundItem[];
  /** Over everything above, so an edited payload shows. */
  sha256: string;
}

export interface BoundsInput {
  invoice: Invoice;
  findings: readonly AuditFinding[];
  decisions?: Readonly<Record<string, FindingDecision>>;
  interval?: DisputeInterval | null;
  /** What a line is called in the hash, when the real words must not be matchable (a masked copy). */
  describe?: (line: number) => string;
}

const hash = (v: unknown) => sha256Hex(canonical(v));

export function disputeBounds({ invoice: inv, findings, decisions = {}, interval, describe }: BoundsInput): DisputeBounds {
  const cur = inv.currency;
  const open = findings.filter((f) => !f.informational && decisions[f.id] !== "dismissed" && decisions[f.id] !== "resolved");
  const sure = (f: AuditFinding) => decisions[f.id] === "confirmed" || (decisions[f.id] !== "held" && f.classification === "LIKELY_ERROR" && f.confidence === "high");
  const total = (list: AuditFinding[]) => toMinor(dedupedAmountAtRisk(list, [inv]), cur);
  let floor = total(open.filter(sure)), upper = total(open), bounded = true;
  const notes: string[] = [];
  if (interval?.kind === "range") {
    if (interval.minMinor < floor) floor = interval.minMinor;
    if (interval.maxMinor > upper) upper = interval.maxMinor;
    notes.push(...interval.reasons);
  } else if (interval?.kind === "withheld") {
    floor = BigInt(0); bounded = false; notes.push(...interval.reasons);
  }

  const items = open.map((f): BoundItem => {
    const lines = inv.lineItems.map((l, i) => ({ l, i })).filter(({ l }) => findingNamesLine(f.id, l.id) || (l.description.length >= 3 && f.evidence.some((e) => e.includes(`"${l.description}"`))));
    const refs = lines.map(({ i }): BoundLine => {
      const proof = inv.lineProofs?.find((p) => p.line === i);
      const spans = proof ? (Object.keys(proof.fields) as ProofField[]).flatMap((field) => { const s = proof.fields[field].span; return s ? [{ field, start: s.start, end: s.end, ...(s.page ? { page: s.page } : {}), text: s.text }] : []; }) : [];
      return { line: i + 1, spans };
    });
    const core = { findingId: f.id, rule: f.ruleId as string, amountMinor: String(toMinor(f.amountAtRisk, cur)), inFloor: sure(f), lines: refs };
    return { ...core, sha256: hash({ ...core, source: inv.sourceSha256 ?? null, billed: lines.map(({ l, i }) => [describe ? describe(i) : l.description, l.quantity, l.unitPrice, l.total]) }) };
  }).sort((a, b) => a.findingId.localeCompare(b.findingId));

  const core = { currency: cur, floorMinor: String(floor), upperMinor: String(upper), bounded, notes, ...(inv.sourceSha256 ? { sourceSha256: inv.sourceSha256 } : {}), items };
  return { ...core, sha256: hash(core) };
}

export const boundText = (minor: string, currency: string): string => fromMinor(BigInt(minor), currency);
