import type { Invoice, Vendor } from "../types";
import { textOf } from "./shared";
import type { NichePackId } from "./types";

const HINTS: Record<Exclude<NichePackId, "payload">, RegExp> = {
  usage: /\b(seats?|licen[cs]es?|per user|users?|members?|tier|overage|over[- ]?limit|excess|prepaid|retainer|true[- ]?up|retroactive|back[- ]?dated|credits? (remaining|balance)|pay[- ]as[- ]you[- ]go|on[- ]demand)\b/i,
  logistics: /\b(demurrage|detention|per[- ]?diem|free time|free days|container|acmi|wet[- ]?lease|block[- ]?hours?|charter|flight hours?|overflight|landing fees?|crew (hotel|accommodation))\b/i,
  hospitality: /\b(service (charge|fee)|gratuity|tips?|trinkgeld|pourboire|propina|mancia|bedienung|servicio|couvert|restaurant|hotel|room (rate|night)|overnight|accommodation|übernachtung|city tax|tourist tax|catering|dinner|lunch)\b/i,
};
const ANY = new RegExp(Object.values(HINTS).map((r) => r.source).join("|"), "i");

/**
 * Which niche packs apply to a bill: the ones the person switched on for the vendor, plus the ones the bill itself announces.
 * An ordinary bill pays for one regex test on its line text and nothing else.
 */
export function activePacks(inv: Invoice, vendor?: Vendor): Set<NichePackId> {
  const terms = vendor?.contract?.niche;
  const on = new Set<NichePackId>(terms?.packs ?? []);
  if (inv.payloads?.length) on.add("payload");
  const text = textOf(inv);
  if (ANY.test(text)) for (const id of Object.keys(HINTS) as (keyof typeof HINTS)[]) if (HINTS[id].test(text)) on.add(id);
  for (const id of terms?.off ?? []) on.delete(id);
  return on;
}
