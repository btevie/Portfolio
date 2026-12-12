import OpenAI from "openai";
import { zodResponseFormat } from "openai/helpers/zod";
import { z } from "zod";
import Papa from "papaparse";
import type { ExtractedInvoice } from "../types";
import { looseAmount } from "../loose";
import { ollamaFetch } from "../ollama-fetch";
import { todayISO } from "../../calendar-date";
import { EnrichAnswerSchema, applyDescriptions, vetRules, type RuleProposal } from "./enrich";
import { AiInvoiceSchema, GUARD_SYSTEM_RULES, assertAiAllowed, cleanAiText, loopbackOllamaUrl, scanInjection, wrapBillText } from "../ai-guard";
import { amountsIn, amountReadings } from "../../grounding/figures";
import { checkMinorMath, sumMinor } from "../../grounding/minor-math";
import { toMinor } from "../../engine/minor";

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
): Promise<{ descriptions: { line: number; from: string; to: string; span?: import("../../grounding/span").SourceSpan }[]; proposals: RuleProposal[]; /** Suggestions dropped because they could not be tied to the bill's text. */ needsReview: number; /** Set when the model was not asked at all, and why. */ abstained?: string }> {
  assertAiAllowed({ text: input, medical: meta.medical });
  assertAiAllowed({ text: descriptions.join("\n") });
  // The document talks to a model instead of describing a bill: it is not read by one. The on-device reader's figures stand.
  const probe = scanInjection(input, descriptions.join("\n"));
  if (probe.flagged) return { descriptions: [], proposals: [], needsReview: 0, abstained: `This bill contains wording aimed at an AI reader (${probe.hits.join("; ")}), so the AI reader skipped it.` };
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
  if (!checked?.success) return { descriptions: [], proposals: [], needsReview: 0 };
  const lines = descriptions.map((description) => ({ description }));
  const applied = applyDescriptions(lines, checked.data, input), proposals = vetRules(checked.data, input);
  const asked = checked.data.contractRates.length + (checked.data.renewal ? 1 : 0);
  return { descriptions: applied.changed, proposals, needsReview: applied.needsReview + Math.max(0, asked - proposals.length) };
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

  // The model's figures are claims. Each must be written in the document, and every sum is made here in integer minor units.
  const cur = parsed.currency, inText = amountsIn(cleanText), dropped: string[] = [];
  const canon = (v: string | undefined): string | null => looseAmount((v ?? "").replace(/^-/, ""));
  const anchored = (v: string | null): v is string => { const r = v === null ? undefined : amountReadings(v)[0]; return r !== undefined && inText.has(r); };
  const sane = (v: string) => toMinor(v, cur) <= BigInt(100_000_000_000);
  const validLines: { description: string; quantity: string; unitPrice: string; total: string; kind: "item" | "fee" }[] = [];
  for (const l of parsed.lines) {
    const amount = canon(l.amount), unit = canon(l.unitPrice), qty = canon(l.quantity);
    if (!amount || toMinor(amount, cur) <= BigInt(0) || SUMMARY_LINE.test(l.description)) continue;
    if (!anchored(amount) || !sane(amount) || (unit !== null && !sane(unit)) || (qty !== null && Number(qty.split(".")[0]) > 1_000_000)) { dropped.push(l.description.slice(0, 40)); continue; }
    validLines.push({ description: l.description, quantity: qty && qty !== "0" ? qty : "1", unitPrice: unit && unit !== "0" && unit !== "0.00" ? unit : amount, total: amount, kind: l.isFee ? "fee" : "item" });
  }
  const itemSum = sumMinor(validLines.filter((l) => l.kind !== "fee").map((l) => l.total), cur);
  const feeSum = sumMinor(validLines.filter((l) => l.kind === "fee").map((l) => l.total), cur);
  const totalSum = sumMinor([itemSum, feeSum], cur);
  const stated = (v: string | undefined) => { const c = canon(v); return c !== null && anchored(c) && sane(c) ? c : null; };
  const statedTotal = stated(parsed.total), statedTax = stated(parsed.taxAmount), statedDisc = stated(parsed.discounts);
  const math = statedTotal ? checkMinorMath({ currency: cur, lines: validLines.map((l) => ({ quantity: l.quantity, unitPrice: l.unitPrice, total: l.total })), discounts: statedDisc ?? "0", taxAmount: statedTax ?? "0", total: statedTotal }) : null;
  const unverified = [parsed.total, parsed.taxAmount, parsed.discounts].filter((v) => canon(v) !== null && toMinor(canon(v) ?? "0", cur) > BigInt(0) && !anchored(canon(v))).length;

  return {
    vendorName: parsed.vendorName || "Unknown Vendor",
    number: parsed.number || "INV-AI",
    date: /^\d{4}-\d{2}-\d{2}$/.test(parsed.date) ? parsed.date : today,
    dueDate: /^\d{4}-\d{2}-\d{2}$/.test(parsed.dueDate) && parsed.dueDate !== parsed.date ? parsed.dueDate : "",
    currency: cur,
    medical: parsed.medical,
    lines: validLines,
    subtotal: itemSum,
    subtotalCalculated: true,
    discounts: statedDisc ?? "0.00",
    fees: feeSum,
    taxAmount: statedTax ?? "0.00",
    total: statedTotal ?? totalSum,
    // A language model can misread a figure, so the person confirms every field before the audit runs.
    lowConfidence: ["vendorName", "number", "date", "dueDate", "total"],
    notes: [
      "Read by the local AI model on this computer (Ollama). It can misread figures, so check every field against the bill.",
      ...(dropped.length ? [`${dropped.length} line${dropped.length === 1 ? "" : "s"} the AI reported could not be found in the bill text and ${dropped.length === 1 ? "was" : "were"} left out: ${dropped.join(", ")}.`] : []),
      ...(unverified ? [`${unverified} figure${unverified === 1 ? "" : "s"} (total, tax or discount) the AI reported could not be found in the bill text and ${unverified === 1 ? "was" : "were"} left blank or recomputed. Check ${unverified === 1 ? "it" : "them"} against the bill.`] : []),
      ...(math && !math.ok ? [`The lines, discount and tax add up to ${math.computedTotal}, not the ${statedTotal} stated. Check the bill.`] : []),
      ...parsed.notes.map((n) => cleanAiText(n, 300)),
    ],
    method: fileType === "csv" ? "csv" : "text",
  };
}
