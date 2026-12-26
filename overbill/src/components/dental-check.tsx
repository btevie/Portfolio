"use client";
import { useMemo, useState } from "react";
import { Button, fieldClass } from "@/components/ui";
import { copySensitive } from "@/lib/clipboard";
import { checkDental, codeOf, dutchQuestion, isDental, parseTariffs } from "@/lib/dental/tariffs";
import { pref } from "@/lib/prefs";
import type { Invoice } from "@/lib/types";

const table = pref("overbill:dental-tariffs"); // public price figures only, never anything from a bill
const euro = (c: number) => `€${(c / 100).toFixed(2)}`;

/** Compares each line of a Dutch dental bill with the maximum price table the person loaded. */
export function DentalCheck({ inv }: { inv: Invoice }) {
  const raw = table.use();
  const tariffs = useMemo(() => { const p = raw ? parseTariffs(raw) : null; return p && "tariffs" in p ? p.tariffs : []; }, [raw]);
  const [error, setError] = useState("");
  const [codes, setCodes] = useState<Record<string, string>>({});
  const [checked, setChecked] = useState(false);
  const [said, setSaid] = useState("");
  if (inv.currency !== "EUR" || !isDental(inv.vendorName, inv.lineItems.map((l) => l.description))) return null;
  const year = Number(inv.date.slice(0, 4));
  const lines = inv.lineItems.map((l) => ({ description: l.description, unitPrice: l.unitPrice, code: codes[l.id] ?? codeOf(l.description) ?? "" }));
  const results = checkDental(lines, year, tariffs);
  const forYear = tariffs.filter((t) => t.year === year).length;
  const above = results.filter((r) => r.status === "above").length;
  const question = dutchQuestion(inv, lines, results, year);

  async function load(file: File | undefined) {
    if (!file) return;
    const text = file.size > 1_000_000 ? "" : await file.text();
    const p = parseTariffs(text);
    if ("error" in p) { setError(p.error); return; }
    setError(""); setChecked(false); table.set(text);
  }

  return (
    <details className="open:w-full" data-testid="dental-check">
      <summary className="mx-auto flex min-h-9 w-fit cursor-pointer list-none items-center rounded-full border border-line px-3 text-xs font-medium text-muted-foreground hover:bg-muted pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">Dutch price check</summary>
      <div className="mx-auto mt-2 max-w-md space-y-2 rounded-xl bg-muted/60 p-3 text-xs">
        <ul className="space-y-1">{inv.lineItems.map((l, i) => {
          const r = results[i];
          const note = r.status === "no-code" ? ""
            : r.status === "unknown-code" ? forYear ? `${r.code} is not in the ${year} prices.` : `Load ${year} prices to check ${r.code}.`
            : !checked ? ""
            : r.status === "above" ? <strong className="text-bad">Above the maximum of {euro(r.maxCents)} by {euro(r.overCents)} each.</strong>
            : `Within the maximum of ${euro(r.maxCents)}.`;
          return (
            <li key={l.id}>
              <div className="flex items-center gap-2"><span className="min-w-0 flex-1 truncate" title={l.description}>{l.description}</span><span className="num">€{l.unitPrice}</span>
                <input aria-label={`Code for line ${i + 1}`} className={`${fieldClass} !h-8 !w-20 !text-xs`} value={lines[i].code} placeholder="code" onChange={(e) => { setChecked(false); setCodes({ ...codes, [l.id]: e.target.value }); }} /></div>
              {note && <p>{note}</p>}
            </li>
          );
        })}</ul>
        {lines.some((l) => !l.code) && <p className="text-muted-foreground">No code on a line? Ask the practice for it.</p>}
        {forYear > 0 && <label className="flex min-h-9 cursor-pointer items-center gap-2 pointer-coarse:min-h-11"><input type="checkbox" className="size-4 shrink-0 accent-[var(--primary)]" checked={checked} onChange={(e) => setChecked(e.target.checked)} />I checked the codes, prices and date against the bill.</label>}
        {checked && <p role="status" className="font-medium">{above ? `${above} line${above === 1 ? "" : "s"} above the maximum.` : "No line with a known code is above the maximum. Other mistakes are still possible."}</p>}
        {question && (checked || !forYear) && <div className="flex items-center gap-2"><Button variant="primary" size="sm" onClick={() => void copySensitive(question).then(() => setSaid("Copied"), () => setSaid("Could not copy"))}>Copy the question in Dutch</Button><span role="status" className="text-muted-foreground">{said}</span></div>}
        <div className="flex flex-wrap items-center gap-x-3">
          <label className="inline-flex min-h-9 cursor-pointer items-center font-semibold text-primary hover:underline pointer-coarse:min-h-11" title="CSV columns: year, code, max, description. Overbill ships no price figures.">{raw ? "Replace price file" : `Load ${year} NZa prices (CSV)`}<input type="file" accept=".csv,text/csv" className="sr-only" aria-label="Load a dental price file" onChange={(e) => { void load(e.target.files?.[0]); e.target.value = ""; }} /></label>
          {raw && <button type="button" className="min-h-9 cursor-pointer text-muted-foreground underline pointer-coarse:min-h-11" onClick={() => { setChecked(false); table.set(""); }}>Remove prices</button>}
        </div>
        {error && <p role="alert" className="text-bad">{error}</p>}
      </div>
    </details>
  );
}
