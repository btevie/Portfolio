import type { Currency, InvoiceLineItem } from "../types";

export type FieldKey = "vendorName" | "number" | "date" | "dueDate" | "currency" | "total";

export interface ExtractedInvoice {
  /** The person altered something on the confirm screen: an example bill then counts as their own. */
  changed?: boolean;
  vendorName: string;
  number: string;
  date: string;
  dueDate: string;
  currency: Currency;
  lines: Omit<InvoiceLineItem, "id">[];
  subtotal: string;
  /** True when `subtotal` was added up from the lines rather than read off the bill, so it is no independent evidence. */
  subtotalCalculated?: boolean;
  /** True when no total was read and `total` was worked out from the lines, so it cannot vouch for them. */
  totalCalculated?: boolean;
  discounts: string;
  fees: string;
  taxAmount: string;
  taxRate?: string;
  total: string;
  /** True for a credit note: amounts are kept positive and the document is tracked rather than audited. */
  isCredit?: boolean;
  /** Fields that could not be read confidently. The UI asks the user to confirm them before auditing. */
  /** Looks like a medical bill (a hint the person can change on the review screen). */
  medical?: boolean;
  lowConfidence: FieldKey[];
  /** Agreed rates or a renewal date the optional local AI found in the bill's text. Only proposals: nothing is saved until the person confirms each one. */
  ruleProposals?: import("./ai/enrich").RuleProposal[];
  /** Contract end date printed on the bill (YYYY-MM-DD), if any. Becomes the vendor's renewal date unless one is already set. */
  contractEnd?: string;
  /** Where the bill says to pay, when it states it in structured form (an e-invoice). Compared with the vendor's confirmed details. */
  payDetails?: import("../types").PayDetails;
  /** The structured file the figures were read from (e-invoice XML), kept so the audit can compare it with the bill later. */
  payloads?: import("../niche/types").StructuredPayload[];
  /** Payment terms carried by a structured invoice ("2/10 net 30"), kept for the early-payment discount tracker. */
  paymentTerms?: string;
  /** The earlier balance the bill prints (signed) and the payments it shows against it. Saved so the next bill can be checked. */
  priorBalance?: string;
  priorPayments?: string;
  /** Carried-over money the printed amount due includes on top of this bill's own `total`. */
  carriedDue?: string;
  /** Rows to look at when the two passes over the text disagree or the figures do not add up. For the review screen; never saved. */
  conflicts?: import("./two-pass").ConflictReport;
  /** What a forgiving read assumed, shown to the user so nothing guessed passes as certain. */
  notes?: string[];
  /** Set when the user confirms a review step: the fields that had been low-confidence. Kept so the audit can say so. */
  confirmedFields?: FieldKey[];
  /** Mean word confidence (0-100) of the photo read. */
  ocrConfidence?: number;
  /** The person ticked that the bill really prints figures that do not add up. */
  figuresConfirmed?: boolean;
  /** The text the figures were read from, shown beside the review form. Never saved with the invoice. */
  rawText?: string;
  /** The text of each page, when the source is paged, so a figure can be traced to its page. Never saved with the invoice. */
  pages?: string[];
  /** Doubts raised by the capture and anchor checks: nothing but the person may clear these. */
  held?: FieldKey[];
  /** Shown to the person but never a doubt: PDF dates, editing tools, a changed layout. Never saved. */
  advisories?: string[];
  /** Hashes of the fixed wording of a PDF, saved so a reissued bill can be compared. */
  layoutPrint?: string;
  /** How this was produced, shown to the user. */
  method: "mock-demo" | "csv" | "text" | "pdf" | "ocr";
}

export type ExtractionInput =
  | { kind: "file"; name: string; type: string; size: number; text?: string; data?: ArrayBuffer; /** Further photos of the same bill. */ more?: { name: string; data: ArrayBuffer }[] }
  | { kind: "text"; text: string };

/**
 * Integration boundary. A real OCR/LLM extractor (e.g. a server route calling a document-AI
 * provider) implements this interface and replaces `extractInvoice` in ./index.ts.
 * Extraction only *reads* a document; every number is validated by the deterministic audit engine.
 */
export interface InvoiceExtractor {
  extract(input: ExtractionInput, ctx: { defaultCurrency: Currency }): Promise<ExtractedInvoice>;
}

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_FILES = 50;
export const MAX_TEXT_CHARS = 50_000;
export const MAX_LINES = 500;
export const MAX_VENDOR_CHARS = 120;
export const MAX_NUMBER_CHARS = 60;
export const MAX_DESC_CHARS = 200;
/** Enables PDF/image upload paths that may fall back to clearly labelled scripted examples if a PDF cannot be opened.
 * Set NEXT_PUBLIC_OVERBILL_MOCK_EXTRACTION=off to refuse PDFs/images entirely and prevent that fallback.
 */
export const MOCK_EXTRACTION_ENABLED = process.env.NEXT_PUBLIC_OVERBILL_MOCK_EXTRACTION !== "off";
export const ACCEPTED_EXT = Object.freeze(["pdf", "png", "jpg", "jpeg", "webp", "csv", "eml", "xml"] as const);

/** The fields the person actually vouched for: one left blank was not confirmed, even if it was asked about. */
export const confirmedOf = (asked: FieldKey[], values: Partial<Record<FieldKey, string>>): FieldKey[] => asked.filter((k) => Boolean(values[k]?.trim()));
