import { normalizeVendor } from "../audit/normalize";
import { duplicateVendorPairs } from "../insights";
import type { AppState, Invoice, PayDetails, Vendor } from "../types";

/** Mailbox providers say nothing about which company wrote: a shared "gmail.com" must never suggest a link. */
const PUBLIC_MAIL = new Set(["gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "msn.com", "yahoo.com", "yahoo.co.uk", "yahoo.fr", "yahoo.de", "yahoo.it", "yahoo.es", "yahoo.ca", "yahoo.com.au", "yahoo.co.jp", "yahoo.in", "ymail.com", "icloud.com", "me.com", "aol.com", "proton.me", "protonmail.com", "gmx.com", "gmx.de", "gmx.net", "web.de", "mail.com", "zoho.com", "fastmail.com", "t-online.de", "hotmail.nl", "ziggo.nl", "kpnmail.nl", "planet.nl", "orange.fr", "free.fr", "wanadoo.fr", "btinternet.com", "sky.com", "qq.com", "163.com"]);
export const MAX_ALIASES = 20;
const MAX_ALIAS_CHARS = 120;

/** The vendor a document name belongs to: by its name or by an alias you linked. Null when none matches. */
export function resolveVendor(name: string, vendors: readonly Vendor[]): Vendor | undefined {
  const key = normalizeVendor(name);
  if (!key) return undefined;
  return vendors.find((v) => normalizeVendor(v.name) === key) ?? vendors.find((v) => v.aliases?.some((a) => normalizeVendor(a) === key));
}

const clean = (s: string) => s.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_ALIAS_CHARS);

/** The vendor with `alias` added, or an explanation of why not. A name that is already another vendor's name or alias is refused: link by merging instead. */
export function addAlias(vendor: Vendor, alias: string, all: readonly Vendor[]): { vendor: Vendor } | { error: string } {
  const a = clean(alias), key = normalizeVendor(a);
  if (!a || !key) return { error: "Type the other name this vendor appears under." };
  if (key === normalizeVendor(vendor.name) || vendor.aliases?.some((x) => normalizeVendor(x) === key)) return { error: "That name is already linked to this vendor." };
  const other = all.find((v) => v.id !== vendor.id && (normalizeVendor(v.name) === key || v.aliases?.some((x) => normalizeVendor(x) === key)));
  if (other) return { error: `${other.name} already uses that name. Merge the two vendors instead.` };
  if ((vendor.aliases?.length ?? 0) >= MAX_ALIASES) return { error: `A vendor can have at most ${MAX_ALIASES} other names.` };
  return { vendor: { ...vendor, aliases: [...(vendor.aliases ?? []), a] } };
}

/**
 * The state after folding `drop` into `keep`. Everything that pointed at the duplicate points at the vendor you keep; the duplicate's
 * name and aliases become aliases of it, so the next bill under that name lands in the same place. Pure: nothing is deleted but the duplicate record.
 */
/** Why two vendors cannot be merged, or null. The kept vendor can hold only so many other names, and none may be lost. */
export function mergeBlocked(s: Pick<AppState, "vendors">, keepId: string, dropId: string): string | null {
  const keep = s.vendors.find((v) => v.id === keepId), drop = s.vendors.find((v) => v.id === dropId);
  if (!keep || !drop) return null;
  const names = new Set([normalizeVendor(keep.name), ...(keep.aliases ?? []).map(normalizeVendor)]);
  for (const n of [drop.name, ...(drop.aliases ?? [])]) { const k = normalizeVendor(n); if (k) names.add(k); }
  return names.size - 1 > MAX_ALIASES ? `Together these vendors have more than ${MAX_ALIASES} other names. Remove some names from one of them first.` : null;
}

export function mergeVendorRecords(s: AppState, keepId: string, dropId: string): AppState {
  const keep = s.vendors.find((v) => v.id === keepId), drop = s.vendors.find((v) => v.id === dropId);
  if (!keep || !drop || keepId === dropId) return s;
  if (mergeBlocked(s, keepId, dropId)) return s; // the names would not all fit: nothing is changed
  const known = new Set([normalizeVendor(keep.name), ...(keep.aliases ?? []).map(normalizeVendor)]);
  const aliases = [...(keep.aliases ?? [])];
  for (const n of [drop.name, ...(drop.aliases ?? [])]) { const k = normalizeVendor(n); if (k && !known.has(k) && aliases.length < MAX_ALIASES) { known.add(k); aliases.push(clean(n)); } }
  const merged: Vendor = {
    ...keep,
    ...(aliases.length ? { aliases } : {}),
    contract: keep.contract ?? drop.contract,
    ...(keep.expectedAmount === undefined && drop.expectedAmount !== undefined ? { expectedAmount: drop.expectedAmount, expectedCurrency: drop.expectedCurrency } : {}),
    monitoring: { enabled: keep.monitoring.enabled || drop.monitoring.enabled, notify: keep.monitoring.notify || drop.monitoring.notify },
  };
  if (merged.contract === undefined) delete merged.contract;
  const baselines = s.ap?.payeeBaselines;
  const movedBaselines = baselines && baselines[dropId] ? (() => { const { [dropId]: moved, ...rest } = baselines; return baselines[keepId] ? rest : { ...rest, [keepId]: moved }; })() : baselines;
  return {
    ...s,
    vendors: s.vendors.filter((v) => v.id !== dropId).map((v) => (v.id === keepId ? merged : v)),
    invoices: s.invoices.map((i) => (i.vendorId === dropId ? { ...i, vendorId: keepId, vendorName: keep.name } : i)),
    recovery: s.recovery.map((r) => (r.vendorId === dropId ? { ...r, vendorId: keepId, vendorName: keep.name } : r)),
    contractRates: s.contractRates.map((c) => (c.vendorId === dropId ? { ...c, vendorId: keepId } : c)),
    ...(s.retainers ? { retainers: s.retainers.map((r) => (r.vendorId === dropId ? { ...r, vendorId: keepId } : r)) } : {}),
    ...(s.guard?.deals ? { guard: { ...s.guard, deals: s.guard.deals.map((d) => (d.vendorId === dropId ? { ...d, vendorId: keepId, vendorName: keep.name } : d)) } } : {}),
    ...(s.ap && movedBaselines !== baselines ? { ap: { ...s.ap, payeeBaselines: movedBaselines } } : {}),
    settings: { ...s.settings, exceptions: s.settings.exceptions.map((e) => (e.vendorId === dropId ? { ...e, vendorId: keepId } : e)) },
  };
}

export interface VendorIdentity { taxIds: Set<string>; ibans: Set<string>; domains: Set<string> }
const alnum = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
const domainOf = (email: string | undefined): string | null => {
  const m = /@([a-z0-9.-]+\.[a-z]{2,})$/i.exec((email ?? "").trim());
  if (!m) return null;
  const d = m[1].toLowerCase();
  return PUBLIC_MAIL.has(d) ? null : d;
};

/** The tax number, bank account and mail domain a vendor's bills and confirmed payee details carry. */
export function vendorIdentity(vendorId: string, invoices: readonly Invoice[], baseline?: PayDetails): VendorIdentity {
  const id: VendorIdentity = { taxIds: new Set(), ibans: new Set(), domains: new Set() };
  const take = (d: PayDetails | undefined) => {
    if (!d) return;
    const t = d.taxId ? alnum(d.taxId) : "", b = d.iban ? alnum(d.iban) : "", m = domainOf(d.remitEmail);
    if (t.length >= 6) id.taxIds.add(t);
    if (b.length >= 15) id.ibans.add(b);
    if (m) id.domains.add(m);
  };
  for (const i of invoices) if (i.vendorId === vendorId && !i.voided) take(i.payDetails);
  take(baseline);
  return id;
}

export interface VendorLinkSuggestion {
  keep: Vendor; drop: Vendor;
  reasons: string[];
  /** "strong": a shared tax number or name match. "check": evidence that needs a second look before merging (a shared bank account or mail domain only). */
  strength: "strong" | "check";
}

const shared = (a: Set<string>, b: Set<string>) => [...a].filter((x) => b.has(x));
const mask = (s: string) => `…${s.slice(-4)}`;

/** Vendors that may be one company: a shared tax number, bank account or mail domain, or a near-identical name. Suggestions only: linking is the person's call. */
export function linkSuggestions(state: Pick<AppState, "vendors" | "invoices" | "ap">): VendorLinkSuggestion[] {
  const vendors = state.vendors;
  const count = new Map<string, number>();
  for (const i of state.invoices) count.set(i.vendorId, (count.get(i.vendorId) ?? 0) + 1);
  const ids = new Map(vendors.map((v) => [v.id, vendorIdentity(v.id, state.invoices, state.ap?.payeeBaselines?.[v.id])]));
  const out = new Map<string, VendorLinkSuggestion>();
  const put = (a: Vendor, b: Vendor, reason: string, strong: boolean) => {
    const pair = [a.id, b.id].sort().join("|");
    const cur = out.get(pair);
    if (cur) { if (!cur.reasons.includes(reason)) cur.reasons.push(reason); if (strong) cur.strength = "strong"; return; }
    const [keep, drop] = (count.get(a.id) ?? 0) >= (count.get(b.id) ?? 0) ? [a, b] : [b, a];
    out.set(pair, { keep, drop, reasons: [reason], strength: strong ? "strong" : "check" });
  };
  for (const p of duplicateVendorPairs(vendors, state.invoices)) put(p.keep, p.drop, p.reason, true);
  for (let x = 0; x < vendors.length; x++) {
    for (let y = x + 1; y < vendors.length; y++) {
      const a = vendors[x], b = vendors[y], ia = ids.get(a.id)!, ib = ids.get(b.id)!;
      const keys = (v: Vendor) => [v.name, ...(v.aliases ?? [])].map(normalizeVendor);
      if (keys(a).some((k) => k && keys(b).includes(k))) put(a, b, "One is already an alias of the other", true);
      for (const t of shared(ia.taxIds, ib.taxIds)) put(a, b, `Same tax number ${mask(t)} on bills from both`, true);
      for (const n of shared(ia.ibans, ib.ibans)) put(a, b, `Same bank account ${mask(n)} on bills from both. If you did not expect this, check with the vendor before merging`, false);
      for (const d of shared(ia.domains, ib.domains)) put(a, b, `Same mail domain ${d}`, false);
    }
  }
  return [...out.values()].sort((p, q) => (p.strength === q.strength ? 0 : p.strength === "strong" ? -1 : 1) || p.keep.name.localeCompare(q.keep.name));
}
