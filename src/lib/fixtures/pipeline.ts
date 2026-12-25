/** Runs one case the way the app would: read, repair by arithmetic for photos, checksum, save, audit, then every quant engine. */
import { auditInvoice, configFromSettings } from "../audit/engine";
import { extractInvoice } from "../extraction";
import { buildInvoice } from "../extraction/build";
import { absoluteAmounts, isCreditDocument, keepCreditSignal } from "../extraction/credit";
import { canonicalizeText } from "../extraction/sanitize";
import { applyArithmeticRepair } from "../extraction/ocr-arithmetic";
import { cleanOcrLines } from "../extraction/ocr-clean";
import { parseText } from "../extraction/parsers";
import { pdfLinesToText } from "../extraction/pdf-layout";
import { reconcile } from "../extraction/reconcile";
import { figuresOutOfStep, OUT_OF_STEP_MESSAGE } from "../extraction/two-pass";
import type { ExtractedInvoice } from "../extraction/types";
import { reconcileEob } from "../medical-audit/checks";
import { parseBillLines, parseEobLines } from "../medical-audit/entry";
import type { AppState, AuditFinding, Currency, Invoice, Vendor } from "../types";
import { runQuantAudit } from "@/quant/orchestrator/run";
import { auditInput } from "@/quant/orchestrator/input";
import type { Fixture } from "./schema";
import { toCents } from "../quant/extreme/core";

export const AS_OF = "2026-12-22";

export interface Run {
  id: string;
  error?: string;
  vendor: string;
  number?: string;
  date: string;
  currency: string;
  lines: number[];
  tax: number;
  total: number;
  reconciles: "ok" | "off" | "na";
  /** Fields the reader would ask the person to confirm. */
  doubts?: string[];
  /** Audit findings that are not just limits of the document. */
  findings: string[];
  quantFlags: string[];
  quantErrors: string[];
  eobExcess?: number;
  /** What the reader said it was sure of, line by line, with the figure it was sure about. */
  confidence: { cents: number; level: "high" | "medium" | "low" }[];
}

async function read(f: Fixture): Promise<ExtractedInvoice> {
  const currency = DEFAULT_CURRENCY;
  if (f.input.kind === "text") return extractInvoice({ kind: "text", text: f.input.text }, { defaultCurrency: currency });
  // The photo path without the image step: the same calls, in the same order, as ocr.ts and parseOcr make on recognised text.
  const lines = cleanOcrLines(f.input.text.split("\n"));
  if (figuresOutOfStep(lines.join("\n"))) throw new Error(OUT_OF_STEP_MESSAGE);
  const text = canonicalizeText(keepCreditSignal(lines.join("\n"), pdfLinesToText(lines)));
  const e = isCreditDocument(text) ? { ...parseText(absoluteAmounts(text), currency, "ocr"), isCredit: true } : parseText(text, currency, "ocr");
  return { ...applyArithmeticRepair(e), rawText: text };
}

/**
 * What the review screen does when the person confirms the figures as read (upload-flow.tsx, finish()): nothing is left unconfirmed, and
 * a blank date becomes the day of entry and a blank due date 30 days after it. No figure is changed.
 */
function confirmed(e: ExtractedInvoice): ExtractedInvoice {
  const date = e.date || AS_OF, dueDate = e.dueDate || new Date(Date.parse(`${date}T00:00:00Z`) + 30 * 86_400_000).toISOString().slice(0, 10);
  return { ...e, date, dueDate, lowConfidence: [], confirmedFields: e.lowConfidence };
}

/** The person's default currency in the run: one no case is billed in, so a currency the reader failed to find cannot pass by luck. */
const DEFAULT_CURRENCY: Currency = "SEK";

/** Runs the cases in order; earlier bills of a series are the later ones' history. */
export async function runCorpus(corpus: readonly Fixture[]): Promise<Run[]> {
  const out: Run[] = [], history = new Map<string, { invoices: Invoice[]; vendors: Vendor[] }>();
  const config = configFromSettings({ sensitivity: "balanced", disabledRules: [] });
  const ordered = [...corpus].sort((a, b) => (a.series?.id ?? a.id).localeCompare(b.series?.id ?? b.id) || (a.series?.index ?? 0) - (b.series?.index ?? 0));
  for (const [n, f] of ordered.entries()) {
    const past = (f.series && history.get(f.series.id)) || { invoices: [], vendors: [] };
    try {
      const e = await read(f), sign = e.isCredit ? -1 : 1;
      const state = { invoices: past.invoices, vendors: past.vendors, recovery: [], medicalBills: {}, settings: {} } as unknown as AppState;
      const { invoice, newVendor } = buildInvoice(confirmed(e), state, 1_700_000_000_000 + n);
      const vendors = newVendor ? [...past.vendors, newVendor] : past.vendors, invoices = [...past.invoices, invoice];
      const findings: AuditFinding[] = invoice.isCredit ? [] : auditInvoice(invoice, { today: AS_OF, invoices, contractRates: [], config }).findings.filter((x) => !x.informational);
      const quant = runQuantAudit(auditInput({ ...state, invoices, vendors }, invoice, findings, AS_OF));
      if (f.series) history.set(f.series.id, { invoices, vendors });
      out.push({
        id: f.id, number: e.number, vendor: e.vendorName, date: e.date, currency: e.currency, lines: e.lines.map((l) => sign * toCents(l.total)), tax: sign * toCents(e.taxAmount), total: sign * (toCents(e.total) + toCents(e.carriedDue ?? "0")), reconciles: reconcile(e).status, doubts: e.lowConfidence,
        findings: findings.map((x) => x.ruleId),
        confidence: (invoice.lineProofs ?? []).map((p, i) => ({ cents: sign * toCents(e.lines[i].total), level: p.confidence })),
        quantFlags: quant.items.filter((i) => i.status === "ok" && i.flag).map((i) => i.id), quantErrors: quant.items.filter((i) => i.status === "error").map((i) => i.id),
        ...(f.eob ? { eobExcess: reconcileEob({ currency: f.currency, lines: parseBillLines(f.eob.billLines, f.currency), patientBalanceMinor: f.eob.patientBalanceCents }, { lines: parseEobLines(f.eob.eobLines, f.currency) }).reduce((s, x) => s + x.amountMinor, 0) } : {}),
      });
    } catch (err) {
      out.push({ id: f.id, error: err instanceof Error ? err.message : String(err), vendor: "", date: "", currency: "", lines: [], tax: 0, total: 0, reconciles: "na", findings: [], quantFlags: [], quantErrors: [], confidence: [] });
    }
  }
  return out;
}
