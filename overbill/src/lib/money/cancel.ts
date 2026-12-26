import { D, formatMoney, isValidDecimal, str2 } from "../audit/money";
import { daysBetween, parseISO } from "../audit/normalize";
import type { Sub } from "../subs/engine";
import type { Currency, Invoice, ISODate } from "../types";
import { sameVendor, type ManualTxn } from "./engine";

/** A cancellation the person made, kept so later charges from the same vendor can be caught. */
export interface Cancellation {
  id: string; subKey: string; name: string; vendorId?: string; amount: string; currency: string; cadence: Sub["cadence"];
  cancelledOn: ISODate; noticeDays: number;
}

const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const addDays = (d: ISODate, n: number) => iso((parseISO(d) ?? 0) + n * DAY);

/** Notice most providers ask for. Utilities and telecom usually want a month; a yearly plan about two weeks; the rest can be cancelled up to the renewal. */
export function defaultNotice(s: Pick<Sub, "category" | "cadence">): number {
  if (s.category === "telecom" || s.category === "utility") return 30;
  if (s.cadence === "yearly") return 14;
  return 0;
}

const HOW: [RegExp, string[]][] = [
  [/netflix/i, ["Sign in on the website, open Account, then Membership.", "Choose Cancel Membership and confirm. Access normally continues to the end of the paid period."]],
  [/spotify/i, ["Sign in on the website (the app cannot cancel), open Account, then Your plan.", "Choose Change plan, then Cancel Premium. If you pay through Apple or Google, cancel there instead."]],
  [/adobe/i, ["Sign in at account.adobe.com, open Plans, then Manage plan, then Cancel your plan.", "An annual plan paid monthly can carry an early-termination fee, so read the screen before confirming."]],
  [/amazon|prime/i, ["Open Account & Lists, then Prime Membership, then Manage Membership.", "Choose End membership and follow the prompts. Look for a refund offer if you have not used the benefits."]],
  [/apple|icloud/i, ["On iPhone: Settings, your name, Subscriptions. On Mac: App Store, your name, Account Settings.", "Pick the subscription and choose Cancel. It stays active until the end of the period."]],
  [/google|youtube|play/i, ["Open Google Play (or YouTube), Payments & subscriptions, then Subscriptions.", "Pick the plan and choose Cancel subscription."]],
  [/microsoft|office ?365|xbox/i, ["Sign in at account.microsoft.com, open Services & subscriptions.", "Choose Manage, then Cancel. Pick the refund option if one is offered."]],
  [/disney|hulu|hbo|max|paramount|peacock/i, ["Sign in on the website, open Account, then Subscription.", "Choose Cancel Subscription. If you pay through a partner or app store, cancel there."]],
  [/dropbox|notion|slack|zoom|atlassian|github|canva/i, ["Sign in as the account owner, open Billing (or Plan) in Settings.", "Choose Cancel plan or Downgrade to free. Export your data first, since it can be removed afterwards."]],
  [/gym|fitness|club|puregym|basic-?fit/i, ["Memberships often need written notice by email or post, not just an app tap.", "Check the contract for the minimum term and notice period, and send the message below by a traceable route."]],
];
const GENERIC: Record<string, string[]> = {
  telecom: ["Check the contract end date and the notice period before you act.", "Ask for the cancellation to be confirmed in writing, with the date service ends.", "Return any equipment and keep proof of postage."],
  utility: ["Give notice in writing and read a final meter reading.", "Ask for the final bill date and keep a copy of the confirmation.", "Check there is no exit fee before the contract end date."],
  default: ["Look for Billing, Plan or Membership in the account settings, then choose Cancel.", "If there is no cancel button, use the support chat or email and ask for written confirmation.", "Screenshot the confirmation page and keep the email."],
};

export interface CancelPlan {
  noticeDays: number; lastSafeDay: ISODate | null; effectiveOn: ISODate; warning: string | null; steps: string[]; message: string;
}

export function cancelPlan(s: Sub, asOf: ISODate, opts: { noticeDays?: number; sender?: string } = {}): CancelPlan {
  // A notice period the person set wins. Otherwise use the longer of the plan's assumed default and what is typical for its kind of bill.
  const noticeDays = Math.max(0, Math.min(120, Math.floor(opts.noticeDays ?? (s.noticeAssumed ? Math.max(defaultNotice(s), s.noticeDays) : s.noticeDays))));
  const effectiveOn = addDays(asOf, noticeDays);
  const lastSafeDay = addDays(s.nextDate, -noticeDays);
  const late = s.daysUntil < noticeDays;
  const warning = noticeDays === 0
    ? (s.daysUntil <= 3 && s.daysUntil >= 0 ? `The next charge is ${s.daysUntil === 0 ? "today" : `in ${s.daysUntil} day${s.daysUntil === 1 ? "" : "s"}`}. Cancel now, but it may still go through.` : null)
    : late ? `Notice period is ${noticeDays} days and the next charge (${s.nextDate}) is only ${Math.max(0, s.daysUntil)} days away. Expect that charge, and probably one more. Ask for it to be waived or credited.`
      : `Notice period is ${noticeDays} days. Give notice by ${lastSafeDay} to avoid the ${s.nextDate} charge.`;
  const how = HOW.find(([re]) => re.test(s.name))?.[1] ?? GENERIC[s.category] ?? GENERIC.default;
  const steps = [...how, `Keep the confirmation. From ${effectiveOn}, any new charge from ${s.name} is a charge after cancellation, and Overbill will flag it.`, ...(s.cancelUrl ? [`Cancellation page you saved: ${s.cancelUrl}`] : [])];
  const message = [
    `Subject: Cancellation of my ${s.name} subscription`, "",
    `Hello,`, "",
    `I am cancelling my ${s.name} subscription (${formatMoney(s.amount, s.currency as Currency)} ${s.cadence}), effective ${effectiveOn}${noticeDays ? `, in line with the ${noticeDays}-day notice period` : ""}.`, "",
    `Please stop all further charges, confirm the cancellation in writing with the date it takes effect, and tell me if any final amount is still due.`,
    `If any charge is taken after that date, I will ask for it to be refunded in full.`, "", `Thank you,`, opts.sender?.trim() || "[your name]",
  ].join("\n");
  return { noticeDays, lastSafeDay: late ? null : lastSafeDay, effectiveOn, warning, steps, message };
}

export function makeCancellation(s: Sub, asOf: ISODate, noticeDays: number, id: string): Cancellation {
  return { id, subKey: s.key, name: s.name, ...(s.vendorId ? { vendorId: s.vendorId } : {}), amount: str2(D(s.amount)), currency: s.currency, cadence: s.cadence, cancelledOn: asOf, noticeDays };
}

export interface ZombieCharge { cancellationId: string; chargeId: string; name: string; date: ISODate; amount: string; currency: string; daysAfter: number; source: "bill" | "manual" }
/**
 * Charges that arrive after a cancellation took effect. A charge on the effective day or inside the notice window is the expected final charge, not a zombie.
 * Credit notes, scripted examples and charges the person dismissed are ignored. The vendor must match by id or by name.
 */
export function zombieCharges(cancels: Cancellation[], invoices: Invoice[], manual: ManualTxn[], dismissed: string[] = []): ZombieCharge[] {
  const out: ZombieCharge[] = [], gone = new Set(dismissed);
  for (const c of cancels) {
    const effective = addDays(c.cancelledOn, c.noticeDays);
    const hit = (id: string, date: string, amount: string, cur: string, source: ZombieCharge["source"], name: string) => {
      if (gone.has(id) || parseISO(date) === null || date <= effective || !isValidDecimal(amount) || D(amount).lte(0)) return;
      out.push({ cancellationId: c.id, chargeId: id, name: name || c.name, date, amount: str2(D(amount)), currency: cur, daysAfter: daysBetween(parseISO(effective)!, parseISO(date)!), source });
    };
    for (const i of invoices) if (!i.isCredit && !i.voided && i.extraction !== "mock" && ((c.vendorId && i.vendorId === c.vendorId) || sameVendor(i.vendorName, c.name))) hit(i.id, i.date, i.total, i.currency, "bill", i.vendorName);
    for (const m of manual) if (sameVendor(m.merchant, c.name)) hit(m.id, m.date, m.amount, m.currency, "manual", m.merchant);
  }
  return out.sort((a, b) => b.date.localeCompare(a.date));
}

/** Message asking for money back for charges taken after cancellation. */
export function zombieRefundMessage(z: ZombieCharge[], c: Cancellation, sender?: string): string {
  const totals = new Map<string, ReturnType<typeof D>>();
  for (const x of z) totals.set(x.currency, (totals.get(x.currency) ?? D(0)).plus(D(x.amount)));
  if (!totals.size) totals.set(c.currency, D(0));
  const asked = [...totals].map(([cur, t]) => formatMoney(t.toFixed(2), cur as Currency)).join(" and ");
  return [`Subject: Charge after cancellation of ${c.name}`, "", "Hello,", "",
    `I cancelled ${c.name} on ${c.cancelledOn}${c.noticeDays ? ` with ${c.noticeDays} days' notice` : ""}. Since then these charges were taken:`,
    ...z.map((x) => `- ${x.date}: ${formatMoney(x.amount, x.currency as Currency)}`), "",
    `Please refund ${asked} and confirm in writing that nothing more will be charged.`, "", "Thank you,", sender?.trim() || "[your name]"].join("\n");
}
