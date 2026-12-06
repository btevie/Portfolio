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
  /** Where the line sits on the imported document. Coordinates only; the document itself is never stored. */
  box?: SourceBox;
  /** Your tax / deductibility tag for this line. Overrides the vendor's. */
  taxCategory?: TaxCategory;
}

/** Position as fractions of the page (0–1, from the top left), so it survives any zoom. */
export interface SourceBox { page: number; x: number; y: number; w: number; h: number }

export type TaxCategory = "reclaimable_vat" | "business" | "medical_fsa" | "personal";

/** A rule you saved for one vendor from your own repeated corrections. Applied to bills added afterwards. */
export type VendorRule = { id: string; vendorId: string; createdAt: ISODate } & (
  | { kind: "line_action"; match: string; value: "pay" | "hold" | "dispute" }
  | { kind: "line_tax"; match: string; value: TaxCategory }
  | { kind: "tax_rate"; value: string }
);

export type PaymentStatus = "unpaid" | "paid" | "overdue";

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
  /** Monotonic ordering used to break date ties (original before re-send). */
  createdAt: number;
}

export interface FxPin { to: Currency; rate: string; date: ISODate }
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
  /** Default tax / deductibility tag for this vendor's lines. */
  taxCategory?: TaxCategory;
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
  tariffs?: Tariff[];
  usage?: UsageRecord[];
  /** When the agreement renews (YYYY-MM-DD). */
  renewalDate?: ISODate;
  /** Days of notice needed to cancel or renegotiate before the renewal date. */
  noticeDays?: number;
  /** The most the price may rise at renewal, in percent. A higher increase is flagged. */
  upliftCapPct?: string;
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
}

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
  exceptions: VendorException[];
  defaults: { dateFormat: DateFormat; timezone: string; paymentTermsDays: number };
  reminders: ReminderSettings;
  setup: { defaultsConfirmed: boolean; dismissed: boolean };
  privacy: { keepUploadedFiles: false; analytics: boolean };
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
  /** Rules saved from repeated corrections. Absent in data saved by older versions. */
  vendorRules?: VendorRule[];
  plan?: OutOfPocketPlan;
  /** Why the user dismissed or confirmed a finding, keyed by finding id. Absent in data saved by older versions. */
  decisionReasons?: Record<string, string>;
  /** Bills ("inv:<id>") and cases ("case:<id>") the person put off, with the day they come back. Absent in data saved by older versions. */
  snoozes?: Record<string, ISODate>;
  /** Extra tracking for invoices the user marked as medical bills, keyed by invoice id. Absent in data saved by older versions. */
  medicalBills?: Record<string, MedicalBill>;
  medicalPlan?: MedicalPlan;
  medicalVisits?: Record<string, MedicalVisitStatement>;
  settings: UserSettings;
}
