import type { AuditFinding, Invoice } from "../types";
import { isEarlier } from "./history";
import { D, formatMoney, str2 } from "./money";
import { daysBetween, normalizeDescription, normalizeInvoiceNumber, normalizeVendor, parseISO } from "./normalize";
import type { AuditContext } from "./types";
import { makeFinding } from "./rules/util";

const tokenCache = new WeakMap<Invoice, Set<string>>();
function tokenSet(inv: Invoice): Set<string> {
  let t = tokenCache.get(inv);
  if (!t) { t = computeTokens(inv); tokenCache.set(inv, t); }
  return t;
}
function computeTokens(inv: Invoice): Set<string> {
  return new Set(
    inv.lineItems
      .flatMap((l) => normalizeDescription(l.description).split(/\s+/))
      .filter((w) => w.length >= 4 && !/^\d+$/.test(w))
  );
}

/** Share of the smaller description set found in the other. Fewer than two shared words is a coincidence ("Service", "Item"), not a match. */
function overlapScore(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let hit = 0;
  for (const t of a) if (b.has(t)) hit++;
  if (hit < 2) return 0;
  return hit / Math.min(a.size, b.size);
}

interface Peer { inv: Invoice; idx: number; t: number; vendor: string; total: number }
const peerCache = new WeakMap<Invoice[], Peer[]>();
/** Candidate peers (dated, non-credit, non-mock) sorted by date once per list, so each invoice only looks at its +-35 day window. */
function peersByDate(list: Invoice[]): Peer[] {
  let p = peerCache.get(list);
  if (!p) {
    p = [];
    list.forEach((o, idx) => {
      if (o.isCredit || o.extraction === "mock") return;
      const t = parseISO(o.date);
      if (t !== null) p!.push({ inv: o, idx, t, vendor: normalizeVendor(o.vendorName), total: Number(o.total) });
    });
    p.sort((a, b) => a.t - b.t || a.idx - b.idx);
    peerCache.set(list, p);
  }
  return p;
}
const WINDOW_DAYS = 35;

export function vendorGraphFindings(inv: Invoice, ctx: AuditContext): AuditFinding[] {
  const out: AuditFinding[] = [];
  const myVendor = normalizeVendor(inv.vendorName);
  const myNum = normalizeInvoiceNumber(inv.number);
  const myDate = parseISO(inv.date);
  const myTotal = D(inv.total);
  if (myDate === null || myTotal.lte(0)) return out;

  const m = (v: string) => formatMoney(v, inv.currency);

  const sorted = peersByDate(ctx.invoices);
  const span = (WINDOW_DAYS + 1) * 86_400_000; // generous; the exact gap test below decides
  let lo = 0, hi = sorted.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (sorted[mid].t < myDate - span) lo = mid + 1; else hi = mid; }
  // Only an equal total can match below. Equal decimals are always equal numbers, so this rules peers out without losing any.
  const total = Number(inv.total), window: Peer[] = [];
  for (let i = lo; i < sorted.length && sorted[i].t <= myDate + span; i++) if (sorted[i].total === total) window.push(sorted[i]);
  window.sort((a, b) => a.idx - b.idx); // original list order, so the first match is the same one as before
  const crossVendorPeers = window.filter(
    (p) => p.inv.id !== inv.id && p.inv.currency === inv.currency && p.vendor !== myVendor && isEarlier(p.inv, inv)
  ).map((p) => p.inv);

  for (const peer of crossVendorPeers) {
    const peerDate = parseISO(peer.date);
    if (peerDate === null) continue;
    const gap = Math.abs(daysBetween(peerDate, myDate));
    if (gap > 35) continue;

    const sameAmount = D(peer.total).eq(myTotal);
    const peerNum = normalizeInvoiceNumber(peer.number);
    const sameRef = myNum.length >= 4 && peerNum === myNum;
    const lineOverlap = overlapScore(tokenSet(inv), tokenSet(peer));

    if (sameAmount && (sameRef || lineOverlap >= 0.6)) {
      out.push(
        makeFinding(inv, {
          ruleId: "duplicate_invoice",
          key: `cross-vendor-${peer.id}`,
          classification: "REVIEW_NEEDED",
          severity: sameRef ? "high" : "medium",
          title: `Cross-vendor duplicate match with "${peer.vendorName}" (${m(inv.total)})`,
          explanation: `This invoice from ${inv.vendorName} (${inv.number}, ${m(inv.total)}) matches an earlier bill from a differently named entity, ${peer.vendorName} (${peer.number} on ${peer.date}), with ${sameRef ? "the same invoice reference" : `${Math.round(lineOverlap * 100)}% overlapping line descriptions`}. Vendors sometimes bill under both a trading name and a holding B.V.`,
          expected: "Single billing entity per charge",
          actual: `Billed by both ${peer.vendorName} and ${inv.vendorName}`,
          difference: m(inv.total),
          evidence: [
            `Entity 1: ${peer.vendorName} · #${peer.number} (${peer.date}) · ${m(peer.total)}`,
            `Entity 2: ${inv.vendorName} · #${inv.number} (${inv.date}) · ${m(inv.total)}`,
            sameRef ? `Identical invoice number: ${inv.number}` : `Line-item keyword overlap: ${Math.round(lineOverlap * 100)}%`,
          ],
          confidence: sameRef ? "high" : "medium",
          confidenceReason: "Cross-entity graph check matched identical amounts and shared references/descriptions across two vendor profiles.",
          uncertainty: "Two independent suppliers can occasionally charge an identical flat fee for similar work.",
          recommendedAction: "Confirm whether both vendor names belong to the same supplier group before paying both invoices.",
          amountAtRisk: str2(myTotal),
        })
      );
      break;
    }
  }

  return out;
}
