"use client";
import { useState } from "react";
import { eobGap, fourWeekCycle, fromCents, promoIncrease, repeatedLines, toCents } from "@/lib/seo/calc";
import type { SeoSlug } from "@/lib/seo/routes";

const BOX = "mt-1 block w-full rounded-lg border border-border bg-background px-3 py-2.5 text-base";
const BAD = "Enter an amount such as 49.95 or 49,95.";

function Amount({ label, value, set }: { label: string; value: string; set: (v: string) => void }) {
  const invalid = value.trim() !== "" && toCents(value) === null;
  return (
    <label className="block font-medium">{label}
      <input inputMode="decimal" className={BOX} value={value} aria-invalid={invalid} onChange={(e) => set(e.target.value)} />
      {invalid && <span className="mt-1 block text-sm font-normal text-bad">{BAD}</span>}
    </label>
  );
}

const Result = ({ children }: { children: React.ReactNode }) => <div role="status" className="num rounded-lg bg-muted p-4 text-lg">{children}</div>;

function Promo() {
  const [was, setWas] = useState(""), [now, setNow] = useState("");
  const a = toCents(was), b = toCents(now);
  const r = a !== null && b !== null ? promoIncrease(a, b) : null;
  return (<>
    <Amount label="Price during the promo" value={was} set={setWas} />
    <Amount label="Price on the new bill" value={now} set={setNow} />
    <Result>{r ? <>Difference per bill: <strong>{fromCents(r.perBill)}</strong>. Over 12 monthly bills: <strong>{fromCents(r.perYear)}</strong>.</> : "The difference appears here."}</Result>
  </>);
}

function Duplicates() {
  const [text, setText] = useState("");
  const r = repeatedLines(text);
  return (<>
    <label className="block font-medium">Charges, one per line
      <textarea className={BOX} rows={8} value={text} onChange={(e) => setText(e.target.value)} placeholder={"Router rental 5.00\nSupport fee 12.50\nRouter rental 5.00"} />
    </label>
    <Result>
      {!r.read ? "Repeated lines appear here." : !r.repeats.length ? `No repeats in ${r.read} line${r.read === 1 ? "" : "s"}.` : (
        <ul>{r.repeats.map((d) => <li key={d.text}>{d.text}: <strong>{d.times} times</strong>, {fromCents(d.extra)} beyond the first</li>)}</ul>
      )}
      {r.skipped.length > 0 && <p className="mt-2 text-sm">Not read (no amount at the end): {r.skipped.join("; ")}</p>}
    </Result>
  </>);
}

function Eob() {
  const [bill, setBill] = useState(""), [eob, setEob] = useState(""), [paid, setPaid] = useState("");
  const a = toCents(bill), b = toCents(eob), c = paid.trim() ? toCents(paid) : BigInt(0);
  const gap = a !== null && b !== null && c !== null ? eobGap(a, b, c) : null;
  return (<>
    <Amount label="Balance on the provider bill" value={bill} set={setBill} />
    <Amount label="Patient responsibility on the EOB" value={eob} set={setEob} />
    <Amount label="Already paid for this claim (optional)" value={paid} set={setPaid} />
    <Result>{gap === null ? "The difference appears here." : gap === BigInt(0) ? "The bill matches the EOB to the cent." : <>The bill asks <strong>{fromCents(gap < BigInt(0) ? -gap : gap)}</strong> {gap > BigInt(0) ? "more" : "less"} than the EOB supports.</>}</Result>
  </>);
}

function Cycle() {
  const [price, setPrice] = useState("");
  const p = toCents(price);
  const r = p !== null ? fourWeekCycle(p) : null;
  return (<>
    <Amount label="Price charged every 28 days" value={price} set={setPrice} />
    <Result>{r ? <>13 bills cost <strong>{fromCents(r.perYear13)}</strong>. 12 monthly bills at the same price would cost {fromCents(r.perYear12)}: a difference of <strong>{fromCents(r.extra)}</strong>.</> : "The yearly cost appears here."}</Result>
  </>);
}

const TOOL: Record<SeoSlug, () => React.ReactElement> = { "expired-promo-rate": Promo, "duplicate-charge": Duplicates, "eob-provider-mismatch": Eob, "28-day-billing-cycle": Cycle };

export function Calculator({ slug }: { slug: SeoSlug }) {
  const Tool = TOOL[slug];
  return <div className="space-y-4"><Tool /><p className="text-sm text-muted-foreground">Calculated in your browser, in whole cents. Nothing you type is sent or saved.</p></div>;
}
