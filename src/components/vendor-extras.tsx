"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { GitMerge, X } from "lucide-react";
import { useAudited } from "@/lib/data/hooks";
import { actions } from "@/lib/data/store";
import { vendorScorecard } from "@/lib/insights";
import { linkSuggestions } from "@/lib/ap/vendor-links";
import type { Vendor } from "@/lib/types";
import { Button, fieldClass } from "@/components/ui";
import { vendorHref } from "@/lib/private-ref";

/** What the findings on this vendor add up to, in numbers. Never a verdict on the vendor. */
export function VendorScorecard({ vendor }: { vendor: Vendor }) {
  const { state, audits } = useAudited();
  const card = useMemo(() => vendorScorecard(vendor, state, Object.fromEntries(Object.entries(audits).map(([id, a]) => [id, a.findings]))), [vendor, state, audits]);
  return (
    <section aria-label="Vendor scorecard" className="mb-5 rounded-xl bg-card px-4 py-3 ring-1 ring-line">
      <p className="text-sm">{card.summary}</p>
      {card.findings > 0 && <dl className="mt-2 grid grid-cols-2 gap-2 text-center text-xs sm:grid-cols-5"><div><dt className="text-muted-foreground">Findings</dt><dd className="num text-base font-semibold">{card.findings}</dd></div><div><dt className="text-muted-foreground">Open</dt><dd className="num text-base font-semibold text-warn">{card.open}</dd></div><div><dt className="text-muted-foreground">Confirmed</dt><dd className="num text-base font-semibold">{card.confirmed}</dd></div><div><dt className="text-muted-foreground">Resolved</dt><dd className="num text-base font-semibold">{card.resolved}</dd></div><div><dt className="text-muted-foreground">Dismissed</dt><dd className="num text-base font-semibold">{card.dismissed}</dd></div></dl>}
    </section>
  );
}

/** Vendors that may be one company: the same tax number, bank account or mail domain, or a near-identical name. Merging moves everything across and is only done when you confirm. */
export function DuplicateVendors() {
  const { state } = useAudited();
  const pairs = useMemo(() => linkSuggestions(state), [state]);
  const [asking, setAsking] = useState<string | null>(null), [mergeErr, setMergeErr] = useState("");
  if (pairs.length === 0) return null;
  return (
    <section aria-label="Possible duplicate vendors" className="mb-4 rounded-xl bg-card p-4 ring-1 ring-line">
      <h2 className="flex items-center gap-2 text-sm font-semibold"><GitMerge className="size-4" aria-hidden />Same vendor twice?</h2>
      <p className="mt-0.5 text-xs text-muted-foreground">Split vendors hide price history and duplicate bills. Merge only if they really are the same company. The name you merge away becomes another name for the vendor you keep.</p>
      {mergeErr && <p role="alert" className="mt-2 text-xs text-bad">{mergeErr}</p>}
      <ul className="mt-2 divide-y divide-line">
        {pairs.map((p) => {
          const key = `${p.keep.id}:${p.drop.id}`;
          return (
            <li key={key} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <span className="min-w-0"><Link href={vendorHref(p.drop.id)} className="font-medium hover:underline">{p.drop.name}</Link> → <Link href={vendorHref(p.keep.id)} className="font-medium hover:underline">{p.keep.name}</Link>{p.reasons.map((r) => <span key={r} className={`block text-xs ${p.strength === "check" ? "text-warn" : "text-muted-foreground"}`}>{r}</span>)}</span>
              {asking === key
                ? <span className="flex gap-2"><Button size="sm" variant="primary" onClick={() => { const e = actions.mergeVendors(p.keep.id, p.drop.id); setMergeErr(e ?? ""); setAsking(null); }}>Yes, merge into {p.keep.name}</Button><Button size="sm" onClick={() => setAsking(null)}>Cancel</Button></span>
                : <Button size="sm" onClick={() => setAsking(key)}>Merge…</Button>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Other names one vendor goes by (a card statement descriptor, a trading name), and a way to fold another vendor into this one by hand. */
export function VendorAliases({ vendor }: { vendor: Vendor }) {
  const { state } = useAudited();
  const [alias, setAlias] = useState(""), [err, setErr] = useState(""), [other, setOther] = useState(""), [sure, setSure] = useState(false);
  const others = useMemo(() => state.vendors.filter((v) => v.id !== vendor.id).sort((a, b) => a.name.localeCompare(b.name)), [state.vendors, vendor.id]);
  const target = others.find((v) => v.id === other);
  return (
    <section aria-label="Other names for this vendor" className="mb-5 rounded-xl bg-card px-4 py-3 ring-1 ring-line" data-testid="vendor-aliases">
      <h2 className="flex items-center gap-2 text-sm font-semibold"><GitMerge className="size-4" aria-hidden />Also known as</h2>
      <p className="mt-0.5 text-xs text-muted-foreground">A card statement may show a different name than the invoice. Link it here and bills under that name join this vendor&apos;s price history, billing pattern and duplicate checks.</p>
      {(vendor.aliases?.length ?? 0) > 0 && (
        <ul className="mt-2 flex flex-wrap gap-2">
          {vendor.aliases!.map((a) => <li key={a} className="flex items-center gap-1 rounded-full bg-muted px-3 py-1 text-xs"><span>{a}</span><button type="button" aria-label={`Unlink ${a}`} className="grid size-5 place-items-center rounded-full hover:bg-line" onClick={() => actions.removeVendorAlias(vendor.id, a)}><X className="size-3" aria-hidden /></button></li>)}
        </ul>
      )}
      <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); const r = actions.addVendorAlias(vendor.id, alias); setErr(r ?? ""); if (!r) setAlias(""); }}>
        <label className="text-xs">Another name<input value={alias} onChange={(e) => setAlias(e.target.value)} maxLength={120} placeholder="e.g. SQ *ACME HOSTING" className={`${fieldClass} mt-1 w-64 max-w-full`} /></label>
        <Button type="submit" size="sm" disabled={!alias.trim()} title={!alias.trim() ? "Type the other name first" : undefined}>Link name</Button>
        {err && <p role="alert" className="basis-full text-xs text-bad">{err}</p>}
      </form>
      {others.length > 0 && (
        <div className="mt-3 flex flex-wrap items-end gap-2 border-t border-line pt-3">
          <label className="text-xs">Merge another vendor into {vendor.name}
            <select value={other} onChange={(e) => { setOther(e.target.value); setSure(false); }} className={`${fieldClass} mt-1 block w-64 max-w-full`}><option value="">Choose a vendor…</option>{others.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</select>
          </label>
          {target && (sure
            ? <><Button size="sm" variant="primary" onClick={() => { const e = actions.mergeVendors(vendor.id, target.id); setErr(e ?? ""); setOther(""); setSure(false); }}>Yes, merge {target.name} here</Button><Button size="sm" onClick={() => setSure(false)}>Cancel</Button></>
            : <Button size="sm" onClick={() => setSure(true)}>Merge…</Button>)}
        </div>
      )}
    </section>
  );
}
