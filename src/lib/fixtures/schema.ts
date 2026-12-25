/** One golden or converted case. Money is signed integer cents: a credit memo's lines, tax and total are negative. */
import { z } from "zod";

export const TAGS = ["credit-memo", "credit-line", "carry-forward", "previous-balance", "multi-page", "eob-mismatch", "eob", "vat-inclusive", "mixed-vat", "rotated-ocr", "ocr-noise", "28-day-cycle", "monthly-series", "control", "external"] as const;
const cents = z.number().int().safe();

export const fixtureSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  source: z.enum(["synthetic", "anonymized", "external:cord", "external:sroie"]),
  license: z.string().min(1),
  currency: z.string().length(3),
  locale: z.string().min(2),
  input: z.object({ kind: z.enum(["text", "ocr"]), text: z.string().min(1).max(50_000) }),
  /** null when the source states no line items (SROIE keys carry only the total). */
  expectedSignedLineCents: z.array(cents).nullable(),
  expectedTaxCents: cents.nullable(),
  expectedTotalDueCents: cents,
  /** Vendor, billing date and currency as the document states them; null when it states none, and then nothing is asserted. */
  expectedVendor: z.string().nullable(),
  expectedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  expectedCurrency: z.string().length(3).nullable(),
  /** The invoice number printed on the document; absent when it prints none or it has not been labelled. */
  expectedNumber: z.string().optional(),
  tags: z.array(z.enum(TAGS)),
  /** A clean control: nothing is wrong with the bill, so any finding is a false positive. */
  clean: z.boolean().default(false),
  /** Bills of one vendor in billing order; the earlier ones are the later ones' history. */
  series: z.object({ id: z.string(), index: z.number().int().min(0) }).optional(),
  /** Insurer statement rows to set against the bill, and what the provider asks for beyond them. */
  eob: z.object({ billLines: z.string(), eobLines: z.string(), patientBalanceCents: cents, expectedExcessCents: cents }).optional(),
  status: z.enum(["verified", "needs-review"]).default("verified"),
  reviewNote: z.string().optional(),
}).refine((f) => f.status === "verified" || !!f.reviewNote, { message: "needs-review cases say why" });

export type Fixture = z.infer<typeof fixtureSchema>;
