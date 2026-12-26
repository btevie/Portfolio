/** Shared domain models. Money is always a decimal *string* — never a JS number. */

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

export type PaymentStatus = "unpaid" | "paid" | "overdue";
export interface InvoiceIntegrity { version: 1; payloadSha256: string; ingestedAt: string }

export interface Invoice {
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
  /** What a forgiving read of messy text assumed (for example "30-day terms assumed"), kept so findings can say so. */
  readNotes?: string[];
  /** The person typed the invoice-level tax rate because the bill did not state one. */
  taxRateByUser?: boolean;
  /** A credit note: the vendor owes you this amount. Amounts are stored positive; it is tracked, not audited, and never counted as spend or money at stake. */
  isCredit?: boolean;
  /** Part of the total the person says they already paid while the rest is held or disputed. Only meaningful while unpaid. */
  paidAmount?: string;
  /** An exchange rate the person typed and pinned, so the converted figure never moves later. Never used in totals. */
  fx?: FxPin;
  /** Fields the person corrected by hand, keyed by field ("date", "total", "line:<id>:unitPrice"). Anything absent came from the reader. */
  edits?: Record<string, FieldEdit>;
  /** The person left this bill out of price history (a one-off or a bad read). It is still audited and still counts for duplicate checks. */
  excludeFromHistory?: boolean;
  /** Where the vendor asks to be paid, as read from the bill or typed by the person. Used only to compare with the vendor's confirmed baseline. */
  payDetails?: PayDetails;
  /** The day the person says they paid this bill. Used to check late fees against timely payment. */
  paidOn?: ISODate;
  /** Where this record came from: the vendor's own bill (default), a card/store charge or a bank statement line. Used to find the same charge recorded twice. */
  recordKind?: "bill" | "card" | "statement";
  /** Monotonic ordering used to break date ties (original before re-send). */
  createdAt: number;
  /** Local first-save seal over the parsed bill payload. It is not a digital signature or trusted timestamp. */
  integrity?: InvoiceIntegrity;
}

export type PayMethod = "bank_transfer" | "direct_debit" | "card" | "cheque" | "other";
/** Payment instructions on one bill. Every field is optional: only what is present is compared. */
export interface PayDetails { iban?: string; accountSuffix?: string; method?: PayMethod; payee?: string }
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
  coding?: Record<string, CodingEntry>;
  signoffs?: Record<string, CloseSignoff>;
  workpaper?: WorkpaperEntry[];
  /** Cash on hand and the floor to keep, for the early-payment timing check. Decimal strings. */
  cash?: { available: string; buffer: string; currency: Currency };
}

/** `rate` and `date` are the reference rate on the bill's date and never move. `nowRate`/`nowDate` are an optional later valuation rate, kept beside it. */
export interface FxPin { to: Currency; rate: string; date: ISODate; nowRate?: string; nowDate?: ISODate }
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
}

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
export type FindingDecision = "open" | "confirmed" | "dismissed" | "resolved";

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
  disabledRules: RuleId[];
  /** Extra words to mask in redacted exports and Privacy mode. */
  redactTerms?: string[];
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
  /** Negotiation guard: promised deals, billing rails and cancellation dates. Absent in data saved by older versions. */
  guard?: GuardState;
  settings: UserSettings;
}
