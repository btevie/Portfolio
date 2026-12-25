"use client";
import { useMemo, useState } from "react";
import { Button, Card, fieldClass } from "@/components/ui";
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
    <Card className="mt-4 space-y-3 p-4" data-testid="dental-check">
      <h3 className="text-center text-base font-semibold">Dutch dental price check</h3>
      <p className="text-center text-sm text-muted-foreground">{forYear ? `Comparing with the ${forYear} prices for ${year} that you loaded.` : `Load the official NZa maximum prices for ${year} to compare. Overbill ships no price figures of its own.`}</p>
      <ul className="space-y-2">{inv.lineItems.map((l, i) => {
        const r = results[i];
        return (
          <li key={l.id} className="rounded-xl bg-muted/60 p-3 text-sm">
            <div className="flex items-start justify-between gap-3"><span className="min-w-0 break-words font-medium">{l.description}</span><span className="num">€{l.unitPrice}</span></div>
            <label className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">Code<input aria-label={`Code for line ${i + 1}`} className={`${fieldClass} max-w-28`} value={lines[i].code} placeholder="none" onChange={(e) => { setChecked(false); setCodes({ ...codes, [l.id]: e.target.value }); }} /></label>
            <p className="mt-1 text-xs">{r.status === "no-code" ? "No code on this line. Ask the practice for it."
              : r.status === "unknown-code" ? `${r.code} is not in the loaded prices for ${year}.`
              : !checked ? "Tick the box below to see the comparison."
              : r.status === "above" ? <strong className="text-bad">Above the maximum of {euro(r.maxCents)} by {euro(r.overCents)} each.</strong>
              : `Within the maximum of ${euro(r.maxCents)}.`}</p>
          </li>
        );
      })}</ul>
      {forYear > 0 && <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm"><input type="checkbox" className="size-5 shrink-0 accent-[var(--primary)]" checked={checked} onChange={(e) => setChecked(e.target.checked)} />I checked the codes, prices and date against the bill.</label>}
      {checked && <p role="status" className="text-center text-sm font-medium">{above ? `${above} line${above === 1 ? "" : "s"} above the maximum.` : "No line with a known code is above the maximum. Other mistakes are still possible."}</p>}
      {question && (checked || !forYear) && <div className="flex flex-col items-center gap-1"><Button variant="primary" onClick={() => void copySensitive(question).then(() => setSaid("Copied"), () => setSaid("Could not copy"))}>Copy the question in Dutch</Button><span role="status" className="text-xs text-muted-foreground">{said}</span></div>}
      <div className="flex flex-wrap items-center justify-center gap-x-4 text-xs">
        <label className="inline-flex min-h-11 cursor-pointer items-center font-semibold text-primary hover:underline">{raw ? "Replace the price file" : "Load a price file (CSV)"}<input type="file" accept=".csv,text/csv" className="sr-only" aria-label="Load a dental price file" onChange={(e) => { void load(e.target.files?.[0]); e.target.value = ""; }} /></label>
        {raw && <button type="button" className="min-h-11 cursor-pointer text-muted-foreground underline" onClick={() => { setChecked(false); table.set(""); }}>Remove prices</button>}
      </div>
      <p className="text-center text-xs text-muted-foreground">Columns: year, code, max, description.</p>
      {error && <p role="alert" className="text-center text-sm text-bad">{error}</p>}
    </Card>
  );
}
