import { actions } from "@/lib/data/store";
import { copySensitive } from "@/lib/clipboard";
import { buildDisputeKit } from "@/lib/dispute-kit";
import { triggerHaptic } from "@/lib/haptics";
import { draftNoteNl, looksDutch } from "@/lib/dispute-nl";
import { track } from "@/lib/funnel";
import { notify } from "@/lib/toast";
import type { AuditFinding, Invoice } from "@/lib/types";

/** The ready-to-send dispute message with what it is based on. Same text the "ready" panel shows. */
export function disputeMessageText(inv: Invoice, f: AuditFinding, senderName: string): string {
  if (looksDutch(inv)) return draftNoteNl(inv, [f], { [f.id]: "confirmed" }, senderName); // the supplier's language; the evidence list is for you, and stays in the app
  const kit = buildDisputeKit(inv, f, "confirmed", senderName);
  return `${kit.message}\n\nWhat this is based on:\n${kit.evidence.map((e) => `- ${e}`).join("\n")}`;
}

/**
 * One tap: confirm the finding, track it in Disputes (never twice), and put the message on the clipboard.
 * Nothing is sent anywhere; the toast says so. Returns whether the clipboard accepted the text.
 */
export async function pushBack(inv: Invoice, f: AuditFinding, senderName: string): Promise<boolean> {
  actions.decideWithUndo(f.id, "confirmed");
  const rec = actions.addRecovery({ vendorId: inv.vendorId, vendorName: inv.vendorName, invoiceId: inv.id, findingId: f.id, title: f.title, amount: f.amountAtRisk, currency: inv.currency, notes: "" });
  try {
    await copySensitive(disputeMessageText(inv, f, senderName));
    track("copied_note");
    triggerHaptic("success");
    notify({ message: "Dispute message copied. Nothing was sent.", href: `/disputes?case=${encodeURIComponent(rec.id)}`, hrefLabel: "View case" });
    return true;
  } catch {
    notify({ message: "Tracked in Disputes. Could not copy, open the case to copy the message." , href: `/disputes?case=${encodeURIComponent(rec.id)}`, hrefLabel: "View case" });
    return false;
  }
}
