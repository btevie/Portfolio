/** Shared domain models. Money is always a decimal *string* — never a JS number. */
import type { QuantSettings } from "./audit/quant-config";
import type { DetailLevel, IntakeAnswers } from "./intake";

/** An ISO 4217 code such as "EUR". The full list lives in `lib/currencies.ts`. */
export type Currency = string;
export type ISODate = string; // YYYY-MM-DD

export interface User {
  id: string;
  name: string;
  email: string;
  company: string;
  /** Profile picture: a small image as a data URL, or an https address (for example from Google). */
  picture?: string;
}

export type LineKind = "item" | "fee";

export interface InvoiceLineItem {
  id: string;
  description: string;
  quantity: string;
  unitPrice: string;
  total: string;
  kind: LineKind;
  /** Tax rate in percent, e.g. "21". Undefined = not stated. */
  taxRate?: string;
  /** Your own call on this line. */
  action?: "pay" | "hold" | "dispute";
}

/** Where a bill's figures were read from: the file name and the lines of it each value was found on. Kept on this device, outside the integrity seal. */
export interface BillOrigin { file: string; read?: "csv" | "text" | "pdf" | "ocr"; snippets: { field: string; text: string }[] }

/** "conflict": the figure was read, but its row does not multiply out or the columns look swapped. */
export type ProofTier = "read" | "inferred" | "conflict";
export type ProofField = "description" | "quantity" | "unitPrice" | "total";
/** How one line was read: its own confidence, and for each field where in the text it was found (offsets into that page's text). */
export interface LineProof {
  /** 0-based index into the bill's lines. */
  line: number;
  confidence: "high" | "medium" | "low";
  fields: Record<ProofField, { tier: ProofTier; span?: import("./grounding/span").SourceSpan & { sha256?: string } }>;
  /** The line of the bill the figures were found on, and its page when the bill has pages. */
  source?: string;
  page?: number;
}
/** Summary figures a medical bill prints, as plain decimals. */
export interface PatientFigures { charges?: string; adjustments?: string; insurerPaid?: string; allowed?: string; responsibility?: string; deductible?: string; copay?: string; coinsurance?: string }

export type PaymentStatus = "unpaid" | "paid" | "overdue";
export interface InvoiceIntegrity { version: 1; payloadSha256: string; ingestedAt: string }

/** What a quote, purchase order, timesheet or rate card allows, to check a bill's quantities (and prices) against. */
export type ApprovedKind = "quote" | "po" | "timesheet" | "rate_card" | "receipt";
export interface ApprovedLine {
  /** Words that must appear in the bill line's description. */
  match: string;
  /** Approved units or hours. Absent on a rate card (prices only). */
  quantity?: string;
  /** Approved price per unit. */
  unitPrice?: string;
  unit?: string;
}
export interface ApprovedDoc { id: string; kind: ApprovedKind; name: string; addedOn: ISODate; lines: ApprovedLine[] }

export interface Invoice {
  /** Hashes of a PDF's fixed wording, for the advisory changed-layout hint. */
  layoutPrint?: string;
  id: string;
  vendorId: string;
  vendorName: string;
  number: string;
  date: ISODate;
  dueDate: ISODate;
  currency: Currency;
  lineItems: InvoiceLineItem[];
  /** As stated on the invoice. Sum of `item` lines. */
  subtotal: string;
  discounts: string;
  /** Sum of `fee` lines, as stated. */
  fees: string;
  taxAmount: string;
  /** Invoice-level stated tax rate in percent, if any. */
  taxRate?: string;
  total: string;
  paymentStatus: PaymentStatus;
  source: "demo" | "upload";
  /** How the figures were obtained. "mock" = scripted demo data; the uploaded file was NOT read. */
  extraction?: "mock" | "csv" | "text" | "pdf" | "ocr";
  /** Fields Overbill could not read confidently and the user confirmed before the audit ran (for example "date"). */
  /** A medical bill: shown prominently, always confirmed, never counted as clear to pay automatically. */
  medical?: boolean;
  uncertainFields?: string[];
  /** Fields the reader was unsure of that nobody has checked. While any are left, no overcharge is claimed. */
  unconfirmedFields?: string[];
  /** What a forgiving read of messy text assumed (for example "30-day terms assumed"), kept so findings can say so. */
  readNotes?: string[];
  /** The person typed the invoice-level tax rate because the bill did not state one. */
  taxRateByUser?: boolean;
  /** The person said the bill really prints these figures (or that a hard-to-read photo was compared). Holds only while the figures are unchanged. */
  figuresConfirmed?: string;
  /** Mean word confidence (0-100) of the photo read this bill came from. */
  ocrConfidence?: number;
  /** Per-line reading record, kept on this device with the bill and outside the integrity seal. */
  lineProofs?: LineProof[];
  /** Set when the line sources were sealed, so completeness can require them. Older bills have none. */
  proofVersion?: 1;
  /** The earlier balance the bill prints (signed) and the payments it shows against it. */
  priorBalance?: string;
  priorPayments?: string;
  /** Unpaid money from an earlier bill that this bill's amount due includes. Not part of `total`, never a charge. See lib/carried.ts. */
  carriedDue?: string;
  /** What a medical bill says about charges, insurer payment and your share. */
  patientFigures?: PatientFigures;
  /** A credit note: the vendor owes you this amount. Amounts are stored positive; it is tracked, not audited, and never counted as spend or money at stake. */
  isCredit?: boolean;
  /** Part of the total the person says they already paid while the rest is held or disputed. Only meaningful while unpaid. */
  paidAmount?: string;
  /** An exchange rate the person typed and pinned, so the converted figure never moves later. Never used in totals. */
  fx?: FxPin;
  /** The vendor's own conversion into this bill's currency, for the markup check. Never used in totals. */
  fxCharged?: FxCharged;
  /** Fields the person corrected by hand, keyed by field ("date", "total", "line:<id>:unitPrice"). Anything absent came from the reader. */
  edits?: Record<string, FieldEdit>;
  /** The person left this bill out of price history (a one-off or a bad read). It is still audited and still counts for duplicate checks. */
  excludeFromHistory?: boolean;
  /** Machine-readable payment or invoice files kept with the bill (Swiss QR-bill, ISO 20022, e-invoice XML), compared with what the bill shows. */
  payloads?: import("./niche/types").StructuredPayload[];
  /** Where the vendor asks to be paid, as read from the bill or typed by the person. Used only to compare with the vendor's confirmed baseline. */
  payDetails?: PayDetails;
  /** The day the person says they paid this bill. Used to check late fees against timely payment. */
  paidOn?: ISODate;
  /** The day the bank or card statement showed the payment. Separate from the invoice dates: a payment that posts after the due day is not late if it was sent in time. */
  postedOn?: ISODate;
  /** The day the money cleared. Informs timing only, never an amount. */
  settledOn?: ISODate;
  /** Payment terms as printed or carried in an e-invoice ("2/10 net 30"). Read for early-payment discounts; never edited by the reader. */
  paymentTerms?: string;
  /** Where this record came from: the vendor's own bill (default), a card/store charge or a bank statement line. Used to find the same charge recorded twice. */
  recordKind?: "bill" | "card" | "statement";
  /**
   * The vendor cancelled this bill, or a corrected bill replaced it. It stays on record but is not owed, not spend, not a payable and not price history.
   * `supersededBy` is the replacement's id when there is one: a revised bill, or a credit memo that reverses it. Replacements can chain (A → B → C). A payment already recorded on a voided bill is a refund owed to you.
   */
  voided?: { on: ISODate; reason?: string; supersededBy?: string };
  /** Quotes, purchase orders, timesheets and rate cards the person attached to check this bill's units and prices against. */
  approved?: ApprovedDoc[];
  /**
   * A promotion or discount the person recorded on this bill: the last day of the discounted price and, if announced, the unit price afterwards.
   * `match` limits it to lines containing those words; without it, it covers the whole bill. Outside the integrity seal.
   */
  promo?: { ends: ISODate; match?: string; standardPrice?: string };
  /** An agreed holdback on this bill, tracked apart from any disputed difference. */
  retention?: Retention;
  /** Monotonic ordering used to break date ties (original before re-send). */
  createdAt: number;
  /** The file and source lines this bill was read from. Absent for demo, hand-entered and older bills. */
  origin?: BillOrigin;
  /** Local first-save seal over the parsed bill payload. It is not a digital signature or trusted timestamp. */
  integrity?: InvoiceIntegrity;
  /** SHA-256 of the file or pasted text this bill was read from, so adding the very same file again can be noticed. Outside the integrity seal. */
  sourceSha256?: string;
  /** Times the same bill arrived again and the person chose "link as re-sent copy": no second record is made, so nothing is counted twice. */
  resends?: BillResend[];
}

/** `revisedTotal` is set when the copy carried a different total (a corrected version): the saved total is not changed. */
export interface BillResend { on: ISODate; file?: string; sha256?: string; revisedTotal?: string }

export type PayMethod = "bank_transfer" | "direct_debit" | "card" | "cheque" | "mobile_wallet" | "other";
/** Payment instructions on one bill. Every field is optional: only what is present is compared. */
export interface PayDetails {
  iban?: string; accountSuffix?: string; method?: PayMethod; payee?: string;
  /** The payment reference or bill-slip number printed on this bill (RF, OGM, QR reference, KID, boleto and so on), as written. Checked for its check digits. */
  reference?: string;
  /** Bank identifier code (8 or 11 characters), upper case. */
  swift?: string;
  /** A non-IBAN account: digits only, with a sort code, routing number or BSB in front when the bill gives one ("123456|12345678"). */
  account?: string;
  /** The vendor's tax / VAT / company registration number, upper case, no spaces. */
  taxId?: string;
  /** Where the vendor asks for remittance advice, lower case. */
  remitEmail?: string;
}
/** What the person confirmed (by phone or from a contract) is the vendor's real payment route. */
export interface PayeeBaseline extends PayDetails { confirmedOn: ISODate }
/** A bill's bucket (cost category). "auto" came from vendor history and can be overridden. */
export interface CodingEntry { bucket: string; by: "auto" | "manual"; at: ISODate; basis?: string }
export type WorkpaperKind = "rule_eval" | "quant_eval" | "override" | "baseline" | "coding" | "signoff" | "export";
/** One line of the audit workpaper. `hash` commits to every earlier line, so a changed or removed line is detectable. */
export interface WorkpaperEntry {
  seq: number;
  /** ISO timestamp. */
  at: string;
  kind: WorkpaperKind;
  /** What it is about: "inv:<id>", "vendor:<id>", "period:2026-11", "file:<name>". */
  ref: string;
  summary: string;
  detail: Record<string, string | number | boolean | string[]>;
  prev: string;
  hash: string;
}
export interface CloseSnapshot { digest: string; totals: { currency: string; bills: number; billed: string; credited: string; paid: string; outstanding: string }[] }
export interface CloseSignoff { period: string; at: string; openItems: number; note?: string; snapshot?: CloseSnapshot }
/** Accounts-payable controls the person has set up. Absent in data saved by older versions. */
export interface ApState {
  payeeBaselines?: Record<string, PayeeBaseline>;
  /** Bills whose changed payment details the person checked directly with the vendor: invoice id to the details that were checked. */
  verified?: Record<string, { sig: string; on: ISODate }>;
  /** Bills that arrived right before a holiday or month end and that the person confirmed are expected: invoice id to the timing that was confirmed. */
  timingOk?: Record<string, { sig: string; on: ISODate }>;
  /** Pre-export confirmations: invoice id to the gate (see ap/export-gates) the person confirmed, with their reason. Valid only for the same gate signature. */
  gateOk?: Record<string, { sig: string; reason: string; on: ISODate }>;
  /** The amount from which a bill needs an explicit confirmation before it goes into a payment list, per currency (decimal string, whole currency units). */
  gateLimits?: Record<string, string>;
  /** Short-pay offsets the person sent a remittance for, by invoice id, until the vendor's credit note arrives. Minor units as decimal strings (see short-pay.ts). */
  shortPays?: Record<string, import("./short-pay").ShortPay>;
  coding?: Record<string, CodingEntry>;
  /** Free-form labels per bill (at most 8 each), kept beside the single category. */
  tags?: Record<string, string[]>;
  signoffs?: Record<string, CloseSignoff>;
  workpaper?: WorkpaperEntry[];
  /** Cash on hand and the floor to keep, for the early-payment timing check. Decimal strings. */
  cash?: { available: string; buffer: string; currency: Currency };
}

/** `rate` and `date` are the reference rate on the bill's date and never move. `nowRate`/`nowDate` are an optional later valuation rate, kept beside it. */
export interface FxPin {
  to: Currency; rate: string; date: ISODate; nowRate?: string; nowDate?: ISODate;
  /** The rate the money actually moved at (bank or card statement). Recorded once, beside the capture rate, which never changes. Separates currency movement from an overcharge. */
  settledRate?: string; settledDate?: ISODate;
}

/**
 * Money the buyer holds back under the contract until a later release (construction retention, holdback). It is not a billing error and not a dispute.
 * `amount` is what was withheld when the bill was issued. `inTotal` says whether the printed total is already net of it ("less retention") or still gross.
 */
export interface Retention { amount: string; /** Contract rate in percent, when known, to check the amount against. */ rate?: string; inTotal: boolean; releaseOn?: ISODate; releasedAmount?: string; releasedOn?: ISODate }
/**
 * What the vendor did when it priced in another currency: its own price list amount in `from`, the rate it applied
 * (invoice currency per 1 `from`) and, optionally, the reference rate the person looked up for that day. The two currencies
 * are never added together: this only compares two rates for one pair.
 */
export interface FxCharged { from: Currency; amount: string; rate: string; refRate?: string; refDate?: ISODate }
export interface FieldEdit { from: string; to: string; at: ISODate }

export type VendorCategory =
  | "Medical"
  | "Infrastructure"
  | "Cloud usage"
  | "Telecom"
  | "Workspace"
  | "Software"
  | "Professional services"
  | "Other";

export interface Vendor {
  id: string;
  name: string;
  category: VendorCategory;
  /** Variable-cost vendors (usage based) get wider tolerances. */
  billing: "fixed" | "variable";
  /** User-defined expected invoice total (decimal string). */
  expectedAmount?: string;
  /** Currency of `expectedAmount`; keeps comparisons within the same currency. */
  expectedCurrency?: Currency;
  monitoring: { enabled: boolean; notify: boolean };
  /** What you agreed with this vendor. All optional: Overbill only uses what you enter. */
  contract?: VendorContract;
  /** Other names this vendor appears under (a card statement descriptor, a trading name). A bill under one of them is filed under this vendor. */
  aliases?: string[];
  /** When you last used what this vendor provides. You enter it; nothing tracks your usage. */
  lastUsedOn?: ISODate;
  /** Other providers' price lists you entered, to compare against your own usage. */
  ratePlans?: RatePlan[];
}

/** One provider's price list. `tiers` uses the "100:0.20, :0.15" form; prices exclude tax. */
export interface RatePlan { name: string; tiers: string; included?: string; standingPerMonth?: string; cashback?: string }

/** A usage price rule the user typed from their contract. Tiers are marginal; the last one has no `upTo`. */
export interface Tariff {
  match: string;
  currency: Currency;
  included?: string;
  tiers: { upTo?: string; price: string }[];
  promoPrice?: string;
  promoEnds?: ISODate;
}

/** One row of a usage or delivery log the person keeps: what was actually used or received in a month. */
export interface UsageRecord { month: string; match: string; quantity: string }

export interface VendorContract {
  feeRules?: FeeRule[];
  tariffs?: Tariff[];
  usage?: UsageRecord[];
  /** When the agreement renews (YYYY-MM-DD). */
  renewalDate?: ISODate;
  /** Days of notice needed to cancel or renegotiate before the renewal date. */
  noticeDays?: number;
  /** The most the price may rise at renewal, in percent. A higher increase is flagged. */
  upliftCapPct?: string;
  /** The day you ended the agreement. A bill dated after it is flagged unless it is a closing bill. */
  cancelledOn?: ISODate;
  /** Opt-in terms for the niche audit packs (structured payloads, usage tiers, logistics, hospitality). */
  niche?: import("./niche/types").NicheTerms;
  /** The smallest amount per bill the agreement commits you to (before tax). A shortfall line above it is flagged. */
  minimumSpend?: string;
  /** Days after the due date the vendor allows before a late fee may apply. */
  graceDays?: number;
}

export interface VendorBaseline {
  vendorId: string;
  sampleSize: number;
  previous: string | null;
  average: string | null;
  avg3m: string | null;
  avg6m: string | null;
  typicalTermsDays: number | null;
  knownDescriptions: string[];
}

export interface ContractRate {
  id: string;
  vendorId: string;
  /** Case-insensitive keyword matched against line descriptions. */
  match: string;
  unitPrice: string;
  unit: string;
  currency: Currency;
  note?: string;
  /** The rate applies to bills dated on or after / on or before these days. Absent = no limit. */
  validFrom?: ISODate;
  validTo?: ISODate;
  /** A temporary price: it wins over a standard rate while in force. */
  promo?: boolean;
  /** Locked from a bill: it applies to that item only, not to every line whose description contains the words. */
  exact?: boolean;
}

/** What your agreement says about one kind of fee, matched on the line description. */
export interface FeeRule { id: string; match: string; currency: Currency; allowed: boolean; /** Most the fee line may be, before tax. */ maxAmount?: string; validFrom?: ISODate; validTo?: ISODate }

/** A pointer to the record behind a claim. */
export interface ProofRef { kind: "bill" | "credit" | "rate" | "fee"; id: string }

export type Classification = "CLEAR" | "REVIEW_NEEDED" | "LIKELY_ERROR";
export type Severity = "low" | "medium" | "high";
export type Confidence = "high" | "medium" | "low";

export type RuleId =
  | "arithmetic"
  | "tax"
  | "duplicate_invoice"
  | "duplicate_line"
  | "dates"
  | "price_history"
  | "contract_rate"
  | "unexpected_fee";

export interface AuditRule {
  id: RuleId;
  name: string;
  description: string;
}

export interface AuditFinding {
  /** The line a finding is about, so two rules flagging it count that money once. */
  lineId?: string;
  id: string;
  invoiceId: string;
  ruleId: RuleId;
  classification: Exclude<Classification, "CLEAR">;
  severity: Severity;
  title: string;
  explanation: string;
  expected: string;
  actual: string;
  difference: string;
  evidence: string[];
  confidence: Confidence;
  confidenceReason: string;
  uncertainty: string;
  recommendedAction: string;
  /** Decimal string, same currency as the invoice. "0.00" when no money is implicated. */
  amountAtRisk: string;
  /** A limit of the document (nothing to check), not a problem with the bill. Never makes an invoice "Review needed". */
  informational?: true;
}

/** User decision on a finding. Engine output is always an *anomaly*; only the user can confirm. */
/** "held": still open, but set aside on purpose (waiting for the vendor or for a document); it leaves the decide-now queue. */
export type FindingDecision = "open" | "confirmed" | "dismissed" | "resolved" | "held";

export type RecoveryStatus =
  | "flagged"
  | "disputed"
  | "vendor_responded"
  | "credit_issued"
  | "recovered"
  | "dismissed";

export type RecoveryEventKind =
  | "opened" | "note" | "status" | "disputed" | "vendor_response" | "counter_offer" | "credit_issued" | "applied" | "received"
  | "correction" | "next_step" | "deadline" | "edit" | "closed" | "reopened";

/** One entry in a case's history. `at` is when the user recorded it; `date` is the real-world date they report. */
export interface RecoveryEvent {
  id: string;
  at: string; // ISO timestamp
  kind: RecoveryEventKind;
  text: string;
  from?: RecoveryStatus;
  to?: RecoveryStatus;
  amount?: string;
  /** Credit note number, refund reference, ticket id… the evidence behind a recorded credit. */
  reference?: string;
  date?: ISODate;
  /** On a contact: this was the formal notice of default (ingebrekestelling), as the person reported. */
  formal?: true;
  /** On a vendor reply: the vendor refused the claim. */
  outcome?: "rejected";
}

/** A claim/dispute deadline the *user* entered, always with the source it came from. Never inferred. */
export interface RecoveryDeadline { date: ISODate; label: string; source: string }

/**
 * `amount` is the amount claimed (at stake). The optional fields below were added later; records stored
 * without them still load and are interpreted by `caseFigures` in lib/recovery.ts.
 */
export interface RecoveryRecord {
  id: string;
  /** The letter tone the person last copied or downloaded for this case. */
  letterTone?: import("./dispute-tone").Tone;
  /** The dispute note as last sent from Overbill, kept so wording that got money back can be reused. */
  sentMessage?: string;
  vendorId: string;
  vendorName: string;
  invoiceId?: string;
  findingId?: string;
  title: string;
  amount: string;
  currency: Currency;
  status: RecoveryStatus;
  /** Legacy single free-text note. New notes are history events. */
  notes: string;
  createdAt: ISODate;
  updatedAt: ISODate;
  source?: "demo" | "user";
  /** Total the vendor has agreed to give back (includes anything already received). */
  confirmedAmount?: string;
  /** Refund money actually received (self-reported; a reference is optional but encouraged). */
  recoveredAmount?: string;
  /** Credit the user reports was applied to their account (self-reported). Kept apart from cash received. */
  appliedAmount?: string;
  nextStep?: string;
  followUpDate?: ISODate;
  deadline?: RecoveryDeadline;
  events?: RecoveryEvent[];
  /** Records the person attached to back this case. */
  proofs?: ProofRef[];
  /** What the vendor's declared price rules allow for this bill, fixed when the case was opened. */
  tariffProof?: import("@/quant/frontier5/tariffProof").TariffProof;
}

/**
 * Credit-note tracking. A credit note being *issued* says nothing about whether the money came back, so the
 * outcome is only ever what the user confirms. The history is append-only: mistakes are reversed, never edited away.
 */
export type CreditEventKind = "linked" | "unlinked" | "applied" | "refunded" | "reversed" | "note";

export interface CreditEvent {
  id: string;
  /** When the user recorded it (ISO timestamp). */
  at: string;
  kind: CreditEventKind;
  text: string;
  /** Settlement events: how much of the credit this settled (positive decimal, credit's currency). */
  amount?: string;
  /** Settlement events: the real-world date the user reports. */
  date?: ISODate;
  /** Evidence: refund reference, remittance advice, statement line, credit-application number… */
  reference?: string;
  /** The bill this event links to, or that the credit was applied to. */
  invoiceId?: string;
  /** Snapshot of "vendor · number" so the history still reads after that bill is deleted. */
  invoiceLabel?: string;
  /** For `reversed`: the id of the settlement event being undone. */
  reverses?: string;
  /** Settlement events: the user ticked "I checked this against my statement / bank". */
  confirmed?: boolean;
}

export interface CreditRecord {
  id: string;
  /** The credit note (an `Invoice` with `isCredit`) this record tracks. */
  creditId: string;
  /** The invoice or later bill the user says this credit relates to. Unset = unmatched. */
  relatedInvoiceId?: string;
  events: CreditEvent[];
}

/**
 * Money paid to a vendor ahead of billing (a retainer, prepayment or deposit). It is drawn down by applying parts of it to later bills
 * from the same vendor, in the same currency. Events reuse the credit-note history: "applied", "refunded", "reversed", "note".
 */
export interface Retainer {
  id: string;
  vendorId: string;
  currency: Currency;
  /** What was paid in, positive decimal. */
  amount: string;
  receivedOn: ISODate;
  label: string;
  /** Evidence for the payment: transfer reference, receipt number. */
  reference?: string;
  events: CreditEvent[];
}

export type ActivityKind = "edit" | "triage" | "decision" | "rate" | "dispute" | "credit" | "retainer" | "import" | "payment" | "close" | "undo" | "other";
/** One record or map entry that a change touched. `before`/`after` are the whole record (absent = it did not exist). */
export interface ActivityChange {
  key: string;
  /** Record id (lists) or map key (maps); absent for a single value. */
  id?: string;
  /** Set when only these fields of an existing record changed: `before` and `after` then hold just those fields (a field missing there did not exist). */
  fields?: string[];
  before?: unknown;
  after?: unknown;
}
/** One line of the local change log. `hash` commits to every earlier line, so a changed or removed line is detectable. */
export interface ActivityEntry {
  seq: number;
  at: string;
  kind: ActivityKind;
  label: string;
  changes: ActivityChange[];
  /** More changed than fits in one line: the line records that it happened, but cannot be undone. */
  partial?: boolean;
  /** For an undo line: the `seq` it reversed. */
  undoes?: number;
  prev: string;
  hash: string;
}

/** A date the user entered (appeal window, payment plan, collection notice). `source` says where it came from; Overbill never infers one. */
export interface MedicalDeadline { id: string; date: ISODate; label: string; source: string; addedOn: ISODate }

/**
 * Tracking for a medical bill. Everything here is something the user recorded themselves. "Checked" means the user says
 * they looked at that document; it says nothing about whether the bill is correct.
 */
export interface MedicalBill {
  /** Whose bill it is ("me", a family member's first name...). Kept short and never put into drafted requests unless the user adds it. */
  forPerson?: string;
  /** Date the user marked "I matched the insurer's statement (EOB) to this bill". */
  statementCheckedOn?: ISODate;
  /** Date the user marked "I received an itemised bill". */
  itemisedReceivedOn?: ISODate;
  /** The user unticked "itemised": do not tick it again from the bill's own lines. */
  itemisedNotReceived?: boolean;
  /** Set on read only, when the tick comes from the bill's own lines. Never saved. */
  itemisedDetected?: boolean;
  /** What the insurer's statement says the patient is responsible for (decimal, the invoice's currency). */
  patientResponsibility?: string;
  /** Date of that statement, so a stale figure can be told from a fresh one. */
  statementDate?: ISODate;
  /** The user chose to pay without the checks above; recorded so the pay run does not nag. */
  payAnywayOn?: ISODate;
  /** Lines from the insurer's statement, typed in by the user, to compare with the bill's own lines. */
  eobLines?: EobLine[];
  /** Short label that groups bills from one visit or stay ("Hospital stay Nov 2026"). Matched ignoring case and spacing. */
  visit?: string;
  /** Drafted requests the person recorded as sent. Overbill sends nothing itself. */
  requests?: SentRequest[];
  deadlines: MedicalDeadline[];
}

export interface SentRequest { id: string; kind: "itemised" | "hold"; sentOn: ISODate; replyBy: ISODate; repliedOn?: ISODate }

/** One line of the insurer's statement, as the user typed it. */
export interface EobLine { id: string; label: string; code?: string; patientOwes: string; /** The price the insurer allows for this line, when the statement shows one. */ allowed?: string }

/** Plan-year figures the user reads from their insurer's statement or plan summary. Used to ask questions, never to decide. */
export interface MedicalPlan {
  year: number;
  currency: Currency;
  deductible?: string;
  deductibleMet?: string;
  outOfPocketMax?: string;
  outOfPocketMet?: string;
  /** When the user last copied these figures from a statement. */
  asOf?: ISODate;
}

/** What one insurer statement says for a whole visit, when it covers several bills. Keyed by the normalised visit label. */
export interface MedicalVisitStatement { label: string; patientResponsibility?: string; statementDate?: ISODate }

export type Sensitivity = "relaxed" | "balanced" | "strict";
export type DateFormat = "dmy" | "mdy" | "iso" | "long";

export interface Thresholds { info: number; review: number; high: number }

/** Checks a user may switch off for one vendor (known usage-based billing, expected recurring fees). */
export type ExceptionRuleId = RuleId;

/** Your own call on an unpaid bill in the review queue. */
export interface TriageEntry { status: "approved" | "snoozed"; until?: ISODate }
/** The insurance plan year and out-of-pocket cap you entered, tracked across the providers you pick. */
export interface OutOfPocketPlan { currency: Currency; cap: string; yearStart: ISODate; vendorIds: string[] }

export interface VendorException {
  id: string;
  vendorId: string;
  ruleId: ExceptionRuleId;
  reason: string;
  /** Last day the exception applies (inclusive). Undefined = until removed. */
  expiresOn?: ISODate;
  createdAt: ISODate;
}

export interface ReminderSettings {
  /** Invoices with open findings that nobody has reviewed for `reviewAfterDays`. */
  overdueReview: boolean;
  /** Unpaid invoices with open findings due within `dueWithinDays`. */
  upcomingDue: boolean;
  /** Disputes with no update for `replyAfterDays`. */
  vendorReply: boolean;
  reviewAfterDays: number;
  dueWithinDays: number;
  replyAfterDays: number;
  /** Also show a browser notification (only while Overbill is open, and only if the browser permits it). */
  browser: boolean;
}

export interface UserSettings {
  currency: Currency;
  /** "custom" when the thresholds were edited by hand. */
  sensitivity: Sensitivity | "custom";
  /** Price-increase thresholds in percent against the vendor baseline. */
  thresholds: Thresholds;
  /** Ignore arithmetic/tax differences up to this amount (decimal string). */
  tolerance: string;
  /** Quant & Audit Controls: tolerances, windows, detector switches and per-vendor overrides. Absent = Balanced. */
  quant?: QuantSettings;
  disabledRules: RuleId[];
  /** Extra words to mask in redacted exports and Privacy mode. */
  redactTerms?: string[];
  /** First-run answers. They choose wording only: no check reads them. */
  intake?: IntakeAnswers;
  /** Whether "More details" on a bill starts open. Absent = folded. Never affects holds or checks. */
  details?: DetailLevel;
  exceptions: VendorException[];
  defaults: { dateFormat: DateFormat; timezone: string; paymentTermsDays: number };
  reminders: ReminderSettings;
  setup: { defaultsConfirmed: boolean; dismissed: boolean };
  privacy: { keepUploadedFiles: false; analytics: boolean };
}

/** How a subscription is actually paid. It decides where cancelling and disputing happens. */
export type Rail = "apple" | "google" | "paypal" | "direct_debit" | "card" | "other";
/** What a plan gives you. Every field is optional: only what is present is compared. Numbers are decimal strings. */
export interface TierSpec { plan?: string; speedMbps?: string; allowance?: string; unlimited?: boolean }
export type DealKind = "discount" | "fee_waiver" | "credit";
/**
 * A discount, fee waiver or credit a vendor promised. Overbill keeps it on watch until the next bill from that vendor shows it,
 * to the cent. `baseline`/`offer` hold the plan before and after so a disguised downgrade is caught.
 */
export interface Deal {
  id: string;
  vendorId: string;
  vendorName: string;
  currency: Currency;
  kind: DealKind;
  promisedOn: ISODate;
  /** Discount: cut per bill on the total you pay. Fee waiver and credit: the one-off amount. */
  amount: string;
  /** Discount: the bill total before the deal. */
  referenceTotal?: string;
  /** Fee waiver: words from the fee's line on the bill. */
  feeMatch?: string;
  baseline?: TierSpec;
  offer?: TierSpec;
  baseMonthly?: string;
  newMonthly?: string;
  /** Monthly price once the promo ends. Unknown means it goes back to `baseMonthly`. */
  standardMonthly?: string;
  promoMonths?: number;
  note?: string;
  /** The checked bill the person has seen and set aside. A newer failing bill re-opens the alert. */
  ack?: string;
}
export interface GuardState {
  deals?: Deal[];
  /** Billing rail the person set for a subscription, keyed by subscription key. */
  rails?: Record<string, Rail>;
}

export interface AppState {
  version: 1;
  user: User;
  vendors: Vendor[];
  invoices: Invoice[];
  contractRates: ContractRate[];
  recovery: RecoveryRecord[];
  /** Tracking for credit notes. Missing in data saved by older versions (treated as empty). */
  credits: CreditRecord[];
  decisions: Record<string, FindingDecision>;
  triage?: Record<string, TriageEntry>;
  plan?: OutOfPocketPlan;
  /** Why the user dismissed or confirmed a finding, keyed by finding id. Absent in data saved by older versions. */
  decisionReasons?: Record<string, string>;
  /** Bills ("inv:<id>") and cases ("case:<id>") the person put off, with the day they come back. Absent in data saved by older versions. */
  snoozes?: Record<string, ISODate>;
  /** Extra tracking for invoices the user marked as medical bills, keyed by invoice id. Absent in data saved by older versions. */
  medicalBills?: Record<string, MedicalBill>;
  medicalPlan?: MedicalPlan;
  medicalVisits?: Record<string, MedicalVisitStatement>;
  ap?: ApState;
  /** Prepaid retainers and deposits being drawn down against later bills. Absent in data saved by older versions. */
  retainers?: Retainer[];
  /** Local append-only change log with undo (see lib/pro/event-log). Absent in data saved by older versions. */
  activity?: ActivityEntry[];
  /** Negotiation guard: promised deals, billing rails and cancellation dates. Absent in data saved by older versions. */
  guard?: GuardState;
  /** Forensic layer: contract ceilings, human reviews of payment-rail signals, approval thresholds. Absent in data saved by older versions. */
  forensic?: ForensicState;
  settings: UserSettings;
}

/** Contract limits typed from the agreement, per vendor. Renewal date and notice days are read from `Vendor.contract`, never entered twice. */
export interface ContractTerms {
  /** Per-unit ceilings for lines whose description contains `match`. */
  caps?: { id: string; match: string; maxUnitPrice: string; unit?: string; validFrom?: ISODate; validTo?: ISODate; note?: string }[];
  /** Volume bands (whole quantity, not marginal): from `fromQty` units up, the unit price may not exceed `maxUnitPrice`. */
  bands?: { id: string; match: string; fromQty: string; maxUnitPrice: string }[];
  /** Escalation limit: a unit price may not rise more than this percent over the same item's price at least `afterDays` earlier. */
  escalation?: { maxPct: string; afterDays?: number };
  /** The most one bill may total, tax included. */
  maxInvoiceTotal?: string;
  /** The day written notice was given. With the vendor's renewal date and notice days it decides whether the next term binds you. */
  noticeGivenOn?: ISODate;
  currency: Currency;
}
export type SignalDecision = "cleared" | "escalated";
/** A person's decision on one bill's payment-rail signals. It holds only for the exact signals reviewed (`sig`). */
export interface SignalReview { sig: string; decision: SignalDecision; on: ISODate; note?: string }
export interface ForensicState {
  terms?: Record<string, ContractTerms>;
  reviews?: Record<string, SignalReview>;
  /** Approval limit per currency (decimal string): bills just under it, close together, are scored as split. */
  thresholds?: Record<string, string>;
  /** Claim size from which a discrepancy goes into the clawback dossier, per currency. */
  highValue?: Record<string, string>;
}
