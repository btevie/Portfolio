import OpenAI from "openai";
import { zodResponseFormat } from "openai/helpers/zod";
import { z } from "zod";
import Papa from "papaparse";
import { D } from "../../audit/money";
import type { ExtractedInvoice } from "../types";
import { looseAmount } from "../loose";
import { ollamaFetch } from "../ollama-fetch";
import { todayISO } from "../../calendar-date";
import { EnrichAnswerSchema, applyDescriptions, vetRules, type RuleProposal } from "./enrich";
import { AiInvoiceSchema, GUARD_SYSTEM_RULES, assertAiAllowed, cleanAiText, loopbackOllamaUrl, wrapBillText } from "../ai-guard";

/** Locale-safe amount: "14,50" is 14.50 (parseFloat would silently read it as 14). */
const amt = (v: string | undefined): number => Number(looseAmount((v ?? "").replace(/^-/, "")) ?? 0);
const SUMMARY_LINE = /^\s*(?:sub\s*-?\s*total|total|te betalen|totaal|amount due|balance|btw|vat|tax|gst)\b/i;
const MODEL = process.env.OVERBILL_LOCAL_MODEL || "llama3.2";

// Fixed to this computer. Never built from user input, so a setting or a document cannot redirect bills elsewhere.
const OLLAMA_BASE = "http://localhost:11434/v1";
if (!loopbackOllamaUrl(OLLAMA_BASE)) throw new Error("The AI endpoint must be Ollama on this computer.");
// Every request the client makes goes through the loopback policy (no redirects, no credentials, no referrer, time-limited).
// Generation on a local model legitimately takes longer than a status check, so it gets a longer limit than the 8 s default.
// A `Request` carries its own method, headers, body and signal: they are copied across (an explicit `init` still wins), so a POST never loses its payload.
const guardedFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  if (typeof input === "string" || input instanceof URL) return ollamaFetch(input, init, { timeoutMs: 120_000 });
  const own: RequestInit = { method: input.method, headers: input.headers, signal: input.signal, ...(input.body ? { body: await input.clone().text() } : {}) };
  return ollamaFetch(input.url, { ...own, ...init }, { timeoutMs: 120_000 });
}) as typeof fetch;
const openai = new OpenAI({ baseURL: OLLAMA_BASE, apiKey: "ollama", maxRetries: 0, timeout: 120_000, fetch: guardedFetch });

const ExtractedInvoiceZodSchema = z.object({
  vendorName: z.string().describe("Company, hospital, utility, or vendor name"),
  number: z.string().describe("Invoice or reference number (or 'UNKNOWN' if missing)"),
  date: z.string().describe("YYYY-MM-DD format (use today if missing)"),
  dueDate: z.string().describe("YYYY-MM-DD format (or empty string if missing)"),
  currency: z.enum(["EUR", "USD", "GBP"]).describe("Detect from symbols (€=EUR, $=USD, £=GBP), default EUR"),
  medical: z.boolean().describe("True if this is a healthcare, dental, hospital, or zorgverzekering bill"),
  lines: z.array(
    z.object({
      description: z
        .string()
        .describe("Original item text PLUS plain-language translation of any codes/jargon (e.g. 'REG-REC — Regulatory Cost Recovery Fee (Company Surcharge)')"),
      quantity: z.string().describe("Numeric string e.g. '1'"),
      unitPrice: z.string().describe("Numeric string with 2 decimals e.g. '79.99'"),
      amount: z.string().describe("Numeric string with 2 decimals e.g. '79.99'"),
      isFee: z.boolean().describe("True if this line is a surcharge, admin fee, collection fee (incassokosten), or regulatory fee"),
    })
  ),
  discounts: z.string(),
  taxAmount: z.string(),
  total: z.string(),
  notes: z
    .array(z.string())
    .describe("Forensic translation notes explaining hidden junk fees, duplicates, or Dutch WIK 14-day rule warnings"),
});

export async function extractBillText(input: string, fileType: "text" | "csv"): Promise<string> {
  if (fileType === "csv" && typeof input === "string") {
    const cleanedCsv = input
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .join("\n");
    const parsed = Papa.parse(cleanedCsv, { header: true, skipEmptyLines: true });
    return JSON.stringify(parsed.data, null, 2);
  }

  return String(input).trim();
}

/**
 * The only thing the app asks the local model to do. Figures are never sent for reading or returned: the model gets the bill text and the line
 * descriptions, and may only (1) reword descriptions in plain language and (2) propose agreed rates or a renewal date quoted from the text.
 * What comes back is checked by `applyDescriptions` / `vetRules`; every amount in the result is the one the on-device reader already found.
 */
export async function aiEnrich(
  input: string,
  descriptions: string[],
  meta: { medical?: boolean; model?: string } = {},
): Promise<{ descriptions: { line: number; from: string; to: string }[]; proposals: RuleProposal[] }> {
  assertAiAllowed({ text: input, medical: meta.medical });
  assertAiAllowed({ text: descriptions.join("\n") });
  const completion = await openai.chat.completions.parse({
    model: meta.model ?? MODEL,
    temperature: 0,
    messages: [
      { role: "system", content: `You tidy invoice wording. Do exactly two things.\n1. For line descriptions that are cryptic (codes, abbreviations, jargon), return a clearer description in the same language, keeping every number exactly as written. Skip lines that are already clear. "i" is the line's index from the list.\n2. If the bill text states an agreed unit rate (a contract or tariff price per unit) or a renewal date and notice period, report them exactly as printed. Otherwise return empty lists and null.\nNever calculate, correct, add up or report totals, taxes or quantities.\n\n${GUARD_SYSTEM_RULES}` },
      { role: "user", content: `Line descriptions:\n${descriptions.map((d, i) => `${i}: ${d}`).join("\n")}\n\nBill text:\n${wrapBillText(input)}` },
    ],
    response_format: zodResponseFormat(EnrichAnswerSchema, "invoice_enrichment"),
  });
  const parsed = completion.choices[0]?.message.parsed;
  const checked = parsed ? EnrichAnswerSchema.safeParse(parsed) : null;
  if (!checked?.success) return { descriptions: [], proposals: [] };
  const lines = descriptions.map((description) => ({ description }));
  return { descriptions: applyDescriptions(lines, checked.data).changed, proposals: vetRules(checked.data, input) };
}

/**
 * @deprecated Reads figures with a model, so the app no longer uses it (the on-device reader and the person's confirmation decide every amount).
 * Kept only for the offline extraction eval and its medical-text guard test.
 */
export async function aiExtractInvoice(
  input: string,
  fileType: "text" | "csv" = "text",
  meta: { medical?: boolean; model?: string } = {},
): Promise<ExtractedInvoice | null> {
  // Hard stop, before anything is built or sent: health documents never reach a model.
  assertAiAllowed({ text: input, medical: meta.medical });
  const cleanText = await extractBillText(input, fileType);
  assertAiAllowed({ text: cleanText });
  const today = todayISO(); // the person's own calendar day, not the UTC day

  const completion = await openai.chat.completions.parse({
    model: meta.model ?? MODEL,
    temperature: 0.1,
    messages: [
      {
        role: "system",
        content: `You are an elite bilingual (English & Dutch) forensic invoice parser with encyclopedic knowledge of medical codes (CPT, DBC/zorgproducten), telecom surcharges, utility tariffs, mechanic labor rates, SaaS billing, and Dutch/EU consumer law (WIK 14-dagenbrief, incassokosten, administratiekosten, BTW).

Your job:
1. Extract the vendor, invoice number, dates (default today: ${today}), currency, and every real line item (ignore blank lines).
2. Expand EVERY obscure code, acronym, or billing abbreviation inside each line's description into clear everyday language (in the same language as the bill) so the audit engine and user immediately see what it actually is.
3. Mark 'isFee = true' on any admin fees, regulatory surcharges, payment fees, or collection fees (incassokosten/aanmaningskosten).
4. Add concise forensic warnings in 'notes' if you spot duplicate charges, disguised company surcharges, vague admin fees, or premature collection fees.

${GUARD_SYSTEM_RULES}`,
      },
      {
        role: "user",
        content: `Parse and decode this bill:\n\n${wrapBillText(cleanText)}`,
      },
    ],
    response_format: zodResponseFormat(ExtractedInvoiceZodSchema, "extracted_invoice"),
  });

  const modelOut = completion.choices[0]?.message.parsed;
  if (!modelOut) return null;
  // The model's answer is untrusted too: lengths are capped, markup and links are stripped, anything off-schema is refused.
  const checked = AiInvoiceSchema.safeParse(modelOut);
  if (!checked.success) return null;
  const parsed = checked.data;
  if (parsed.medical) assertAiAllowed({ medical: true });

  // Figures the model reports must be believable: a fabricated trillion-euro total or line is refused, not shown.
  const MAX_AMOUNT = 1_000_000_000;
  if (parsed.lines.some((l) => amt(l.amount) > MAX_AMOUNT || amt(l.unitPrice) > MAX_AMOUNT || amt(l.quantity) > 1_000_000) || amt(parsed.total) > MAX_AMOUNT || amt(parsed.taxAmount) > MAX_AMOUNT) return null;
  const validLines = parsed.lines
    .filter((l) => amt(l.amount) > 0 && !SUMMARY_LINE.test(l.description))
    .map((l) => ({
      description: l.description,
      quantity: String(amt(l.quantity) || 1),
      unitPrice: (amt(l.unitPrice) || amt(l.amount)).toFixed(2),
      total: amt(l.amount).toFixed(2),
      kind: l.isFee ? ("fee" as const) : ("item" as const),
    }));

  // Calculate exact subtotal (non-fee items) and fees in TypeScript so Overbill's arithmetic engine never flags a false mismatch
  const itemSum = validLines
    .filter((l) => l.kind !== "fee")
    .reduce((sum, l) => sum.plus(D(l.total)), D(0));
  const feeSum = validLines
    .filter((l) => l.kind === "fee")
    .reduce((sum, l) => sum.plus(D(l.total)), D(0));
  const totalSum = itemSum.plus(feeSum);

  return {
    vendorName: parsed.vendorName || "Unknown Vendor",
    number: parsed.number || "INV-AI",
    date: /^\d{4}-\d{2}-\d{2}$/.test(parsed.date) ? parsed.date : today,
    dueDate: /^\d{4}-\d{2}-\d{2}$/.test(parsed.dueDate) && parsed.dueDate !== parsed.date ? parsed.dueDate : "",
    currency: parsed.currency,
    medical: parsed.medical,
    lines: validLines,
    subtotal: itemSum.toFixed(2),
    subtotalCalculated: true,
    discounts: amt(parsed.discounts).toFixed(2),
    fees: feeSum.toFixed(2),
    taxAmount: amt(parsed.taxAmount).toFixed(2),
    total: (amt(parsed.total) ? D(amt(parsed.total)) : totalSum).toFixed(2),
    // A language model can misread a figure, so the person confirms every field before the audit runs.
    lowConfidence: ["vendorName", "number", "date", "dueDate", "total"],
    notes: ["Read by the local AI model on this computer (Ollama). It can misread figures, so check every field against the bill.", ...parsed.notes.map((n) => cleanAiText(n, 300))],
    method: fileType === "csv" ? "csv" : "text",
  };
}
