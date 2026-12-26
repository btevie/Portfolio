import { lineCode } from "../medical-tracking";
import type { Invoice, MedicalBill } from "../types";
import { minorOf } from "./money";
import type { Eob, ProviderBill } from "./types";

const ISO = /\b(\d{4}-\d{2}-\d{2})\b/;
/** Modifiers only count right after the code ("99213-25", "99213 mod 59, LT"), never from a date further along the line. */
const MOD = /^\s*(?:-|mod(?:ifier)?s?[:\s-]*)([A-Z0-9]{2}(?:[,/]\s*[A-Z0-9]{2})*)(?![\w-])/i;

/** Reads the existing medical invoice into the audit's own shape. Service date, modifiers and units come from the line text when present. */
export function fromInvoice(inv: Invoice, m?: MedicalBill): { bill: ProviderBill; eob?: Eob } {
  const cur = inv.currency;
  const bill: ProviderBill = {
    currency: cur,
    lines: inv.lineItems.map((l) => {
      const code = lineCode(l.description) ?? undefined;
      const mods = code ? MOD.exec(l.description.slice(l.description.toUpperCase().indexOf(code) + code.length))?.[1] : undefined;
      return { id: l.id, description: l.description, code, modifiers: mods ? mods.toUpperCase().split(/[,\s/]+/).filter(Boolean) : undefined, serviceDate: ISO.exec(l.description)?.[1], units: Math.max(1, Math.round(Number(l.quantity) || 1)), amountMinor: minorOf(l.total, cur) };
    }),
    patientBalanceMinor: m ? minorOf(inv.total, cur) : undefined,
    text: inv.lineItems.map((l) => l.description).join("\n"),
  };
  const eob: Eob | undefined = m?.eobLines?.length ? {
    // The saved statement lines carry no insurer-paid figure: it is taken as allowed − you owe, and only where an allowed amount was typed.
    lines: m.eobLines.map((e) => {
      const allowed = e.allowed === undefined ? undefined : minorOf(e.allowed, cur), owes = minorOf(e.patientOwes, cur);
      const code = e.code?.toUpperCase(), billed = code ? bill.lines.find((l) => l.code === code)?.amountMinor : undefined;
      return { id: e.id, label: e.label, code: e.code?.toUpperCase(), billedMinor: billed ?? allowed ?? 0, allowedMinor: allowed, insurerPaidMinor: allowed === undefined ? 0 : Math.max(0, allowed - owes), patientRespMinor: owes };
    }),
  } : undefined;
  return { bill, eob };
}
