import { D } from "../money";
import { normalizeDescription, parseISO, DAY } from "../normalize";
import { lineCode } from "../../medical-tracking";
import type { Invoice, InvoiceLineItem, MedicalBill, Vendor } from "../../types";
import { auditMedicalEob, type MedicalInput } from "./medical";
import { auditTelecom, type TelecomContext } from "./telecom";
import type { DomainFinding, Domain } from "./types";
import { auditUtility, type UsagePoint, type UtilityBill } from "./utilities";

const num = "(\\d+(?:[.,]\\d+)?)";
const clean = (s: string) => s.replace(",", ".");
const ENERGY = /\b(electric(ity)?|gas|energy|kwh|power|water|m3|m³|usage|consumption|strom|arbeitspreis|verbruik|stroom)\b/i;
const STANDING = /\b(standing|daily|fixed|supply) (charge|fee)|\bvastrecht|\bgrundpreis|\bbasic fee/i;
const TELECOM = /\b(mobile|broadband|internet|fibre|fiber|roaming|sim|data plan|modem|router|voicemail|landline|telephone|data overage)\b/i;
const METER = /\b(meter|reading|kwh|m3|m³)\b/i;

const lineText = (inv: Invoice) => inv.lineItems.map((l) => l.description).join("\n");

/** Which engines apply to a bill. Decided from what the bill says, never from a guess about the vendor. */
export function domainsOf(inv: Invoice, vendor?: Vendor): Domain[] {
  const out: Domain[] = [];
  const t = lineText(inv);
  if (inv.medical || vendor?.category === "Medical") out.push("medical");
  if (vendor?.category === "Telecom" || TELECOM.test(t)) out.push("telecom");
  if (inv.lineItems.some((l) => STANDING.test(l.description)) || (METER.test(t) && inv.lineItems.some((l) => ENERGY.test(l.description)))) out.push("utility");
  return out;
}

const energyLines = (inv: Invoice): InvoiceLineItem[] => inv.lineItems.filter((l) => l.kind === "item" && ENERGY.test(l.description) && !STANDING.test(l.description) && D(l.quantity).gt(0));

/** A utility bill's figures as printed on it: meter readings, billed units, energy and standing charges. Tariffs come from the vendor's agreed tariffs, if any. */
export function utilityFromInvoice(inv: Invoice, vendor?: Vendor): UtilityBill | null {
  const t = lineText(inv);
  const range = new RegExp(`(?:meter|reading)[^\\d\\n]{0,24}${num}\\s*(?:to|-|–|→)\\s*${num}`, "i").exec(t);
  const prev = new RegExp(`previous\\s+(?:meter\\s+)?reading\\D{0,12}${num}`, "i").exec(t), curr = new RegExp(`(?:current|present|closing)\\s+(?:meter\\s+)?reading\\D{0,12}${num}`, "i").exec(t);
  const meterStart = range ? clean(range[1]) : prev ? clean(prev[1]) : undefined, meterEnd = range ? clean(range[2]) : curr ? clean(curr[1]) : undefined;
  const e = energyLines(inv), st = inv.lineItems.find((l) => STANDING.test(l.description) && D(l.total).gt(0));
  if (!e.length && !st) return null;
  const units = e.reduce((a, l) => a.plus(D(l.quantity)), D(0));
  const tariff = e.length === 1 ? vendor?.contract?.tariffs?.find((x) => normalizeDescription(e[0].description).includes(normalizeDescription(x.match))) : undefined;
  return {
    ...(meterStart !== undefined && meterEnd !== undefined ? { meterStart, meterEnd } : {}),
    billedUnits: units.toString(),
    estimated: /\b(estimated|est\.? read|geschat|geschätzt)\b/i.test(t) || undefined,
    ...(e.length > 1 ? { touBands: e.map((l) => ({ name: l.description, units: l.quantity, rate: l.unitPrice })) } : {}),
    ...(tariff ? { tiers: tariff.tiers.map((x) => ({ upTo: x.upTo, rate: x.price })) } : {}),
    billedEnergy: e.length ? e.reduce((a, l) => a.plus(D(l.total)), D(0)).toString() : undefined,
    ...(st ? { periodDays: Math.round(D(st.quantity).toNumber()), standingRate: st.unitPrice, billedStanding: st.total } : {}),
  };
}

const pointOf = (inv: Invoice): UsagePoint | null => {
  const e = energyLines(inv);
  return e.length ? { units: e.reduce((a, l) => a.plus(D(l.quantity)), D(0)).toString(), energy: e.reduce((a, l) => a.plus(D(l.total)), D(0)).toString() } : null;
};

/** Earlier bills of the same vendor, newest first, for the spike and seasonality checks. */
export function utilityHistory(inv: Invoice, all: Invoice[]) {
  const t = parseISO(inv.date);
  const mine = all.filter((x) => x.vendorId === inv.vendorId && x.id !== inv.id && !x.isCredit && t !== null && (parseISO(x.date) ?? Infinity) < t).sort((a, b) => b.date.localeCompare(a.date));
  const priorUnits = mine.map((x) => pointOf(x)).filter((p): p is UsagePoint => !!p).map((p) => D(p.units).toNumber()).slice(0, 12);
  const prevInv = mine[0], prev = prevInv ? pointOf(prevInv) : null;
  const near = (x: Invoice, target: number) => Math.abs((parseISO(x.date) ?? 0) - target) <= 20 * DAY;
  const lyCur = t === null ? undefined : mine.find((x) => near(x, t - 365 * DAY));
  const lyPrev = lyCur ? mine.filter((x) => (parseISO(x.date) ?? 0) < (parseISO(lyCur.date) ?? 0)).sort((a, b) => b.date.localeCompare(a.date))[0] : undefined;
  const a = lyCur && pointOf(lyCur), b = lyPrev && pointOf(lyPrev);
  return { priorUnits, prev: prev ?? undefined, lastYear: a && b ? { cur: a, prev: b } : undefined };
}

export function auditUtilityInvoice(inv: Invoice, all: Invoice[], vendor?: Vendor): DomainFinding[] {
  const b = utilityFromInvoice(inv, vendor);
  return b ? auditUtility(b, utilityHistory(inv, all)) : [];
}

/** Telecom: the bill's own lines plus what the person told Overbill about the account. Overage uses "N GB used" text on the bill when present. */
export function auditTelecomInvoice(inv: Invoice, ctx: TelecomContext = {}): DomainFinding[] {
  const lines = inv.lineItems.filter((l) => D(l.total).gt(0)).map((l) => ({ id: l.id, description: l.description, amount: l.total }));
  const t = lineText(inv);
  const used = new RegExp(`(?:data\\s+)?(?:used|usage)\\D{0,10}${num}\\s*gb|${num}\\s*gb\\s+(?:used|of data)`, "i").exec(t);
  const roam = new RegExp(`roaming\\D{0,16}${num}\\s*gb`, "i").exec(t);
  const over = inv.lineItems.find((l) => /\b(overage|excess data|extra data|data over)/i.test(l.description) && !/roaming/i.test(l.description));
  const roamLine = inv.lineItems.find((l) => /roaming/i.test(l.description) && D(l.total).gt(0));
  const dataGb = used ? clean(used[1] ?? used[2]) : undefined;
  const usage = ctx.plan && dataGb ? { dataGb, ...(roam ? { roamingGb: clean(roam[1]) } : {}) } : undefined;
  return auditTelecom(lines, { ...ctx, usage: usage ?? ctx.usage, billedOverage: over?.total ?? ctx.billedOverage, billedRoaming: roamLine?.total ?? ctx.billedRoaming });
}

const SERVICE_DATE = /\b(\d{4}-\d{2}-\d{2})\b/;
/** Medical: lines with codes and service dates from the bill, EOB figures from what the person typed from the insurer's statement. */
export function medicalInputFromInvoice(inv: Invoice, m?: MedicalBill): MedicalInput {
  const paid = D(inv.paidAmount);
  const eobLines = m?.eobLines ?? [];
  const sum = eobLines.reduce((a, e) => a.plus(D(e.patientOwes)), D(0));
  return {
    lines: inv.lineItems.filter((l) => l.kind === "item" || lineCode(l.description)).map((l) => ({ id: l.id, code: lineCode(l.description) ?? undefined, label: l.description, date: SERVICE_DATE.exec(l.description)?.[1], patientAmount: l.total })),
    billedPatientBalance: D(inv.total).minus(paid).toString(),
    eob: eobLines.length || m?.patientResponsibility !== undefined ? { lines: eobLines.map((e) => ({ code: e.code, allowed: e.allowed, patientOwes: e.patientOwes })), patientResponsibility: m?.patientResponsibility ?? (eobLines.length ? sum.toString() : undefined) } : undefined,
  };
}
export const auditMedicalInvoice = (inv: Invoice, m?: MedicalBill): DomainFinding[] => auditMedicalEob(medicalInputFromInvoice(inv, m));
