import { actionQueue, invoiceExposure } from "@/lib/data/selectors";
import { isSimulated } from "@/lib/evidence";
import { SAMPLE_AUDIT_HREF } from "@/lib/sample-href";
import { formatMoney } from "@/lib/audit/money";
import type { Audits } from "@/lib/data/selectors";
import type { AppState } from "@/lib/types";

/** One calm next move shown where a screen would otherwise stop. Never urgent, never a countdown, never a nag. */
export interface Step { id: string; label: string; hint?: string; /** A plain tabular figure shown beside the label. */ count?: number; href?: string; onClick?: () => void }

export interface ContinuationContext {
  /** The bill the person is looking at now; it is never offered back to them. */
  invoiceId?: string;
  /** Hrefs (or href prefixes) to leave out, usually the screen the person is already on. */
  skip?: string[];
  limit?: number;
}

const OPEN_CASE = new Set(["flagged", "disputed", "vendor_responded", "credit_issued"]);

/**
 * Where to go from a screen with nothing left to do. Built only from the person's own local data:
 * another flagged bill, cases still open, recurring charges, then the sample or a fresh upload.
 */
export function continuationSteps(state: AppState, audits: Audits, ctx: ContinuationContext = {}): Step[] {
  const real = state.invoices.filter((i) => !i.isCredit && !isSimulated(i));
  const out: Step[] = [];

  const seen = new Set<string>();
  const flagged = actionQueue(state, audits).map((q) => q.invoice).filter((i) => i.id !== ctx.invoiceId && !seen.has(i.id) && !!seen.add(i.id));
  if (flagged[0]) {
    const open = (audits[flagged[0].id]?.findings ?? []).filter((f) => !f.informational);
    const stake = invoiceExposure(open, flagged[0].total);
    out.push({
      id: "flagged", href: `/invoices/${flagged[0].id}`, count: flagged.length,
      label: flagged.length === 1 ? `Look at ${flagged[0].vendorName} next` : `Look at the next flagged bill`,
      hint: stake.gt(0) ? `${flagged[0].vendorName}, ${formatMoney(stake.toFixed(2), flagged[0].currency)} may be overcharged` : flagged[0].vendorName,
    });
  }

  const cases = state.recovery.filter((r) => OPEN_CASE.has(r.status) && r.source !== "demo");
  if (cases.length) out.push({ id: "cases", href: "/disputes", count: cases.length, label: cases.length === 1 ? "Follow your open dispute" : "Follow your open disputes", hint: "See who has replied and what is due" });

  if (real.length) out.push({ id: "recurring", href: "/subscriptions", label: "Check recurring charges", hint: "Price rises and charges that repeat" });
  else out.push({ id: "sample", href: SAMPLE_AUDIT_HREF, label: "Try a sample bill", hint: "A made-up bill with a real-looking overcharge" });

  out.push({ id: "upload", href: "/invoices/new", label: real.length ? "Check another bill" : "Check your own bill", hint: "Stays on this device" });

  const skip = ctx.skip ?? [];
  return out.filter((s) => !s.href || !skip.some((p) => s.href === p || s.href!.startsWith(`${p}/`))).slice(0, ctx.limit ?? 3);
}
