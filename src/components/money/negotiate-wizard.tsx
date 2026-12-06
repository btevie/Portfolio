"use client";
import { useMemo, useState } from "react";
import { Check, Copy, PiggyBank } from "lucide-react";
import { Button, Card, Field, fieldClass, SectionHeader } from "@/components/ui";
import { formatMoney } from "@/lib/audit/money";
import { copySensitive } from "@/lib/clipboard";
import { moneyActions } from "@/lib/money/store";
import { leverage, NEG_CATEGORIES, retentionScript, savings, type NegCategory } from "@/lib/money/negotiate";
import { notify } from "@/lib/toast";
import { triggerHaptic } from "@/lib/haptics";
import type { Currency } from "@/lib/types";
import { today } from "@/lib/data/selectors";
import { StepProgress } from "@/components/ui/step-progress";
import { useMoney } from "./use-money";
import { CADENCE_LABEL } from "@/lib/subs/engine";

const m = (v: string, c: string) => formatMoney(v, c as Currency);
const AMT = /^\d{1,9}(\.\d{1,2})?$/;
const monthlyOf = (s: { monthly: number }) => s.monthly.toFixed(2);
const guess = (c: string): NegCategory => (c === "telecom" ? "internet" : c === "subscription" ? "saas" : "internet");

/** Guided "Lower my bill": pick a bill, see the competitor gap, copy the retention script, log the result. */
export function NegotiateWizard() {
  const { subs, currency, money } = useMoney();
  const candidates = useMemo(() => subs.filter((s) => s.mark !== "cancelled" && s.currency === currency), [subs, currency]);
  const [step, setStep] = useState(1);
  const [pick, setPick] = useState("");
  const [f, setF] = useState({ vendor: "", category: "internet" as NegCategory, current: "", competitor: "", competitorName: "", target: "", result: "" });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  function choose(key: string) {
    setPick(key);
    const s = candidates.find((c) => c.key === key);
    if (s) setF({ ...f, vendor: s.name, current: monthlyOf(s), category: guess(s.category) });
  }
  const current = f.current.replace(",", "."), comp = f.competitor.replace(",", "."), result = f.result.replace(",", ".");
  const lv = AMT.test(current) && AMT.test(comp) ? leverage(current, comp) : null;
  const selected = candidates.find((s) => s.key === pick);
  const script = AMT.test(current) && f.vendor.trim() ? retentionScript({ vendor: f.vendor.trim(), category: f.category, currency, current,
    ...(selected?.source === "bills" ? { billsOnFile: selected.series.length, since: selected.series[0]?.date, ...(selected.hike ? { priorRate: selected.hike.prior.toFixed(2), rateChangePct: selected.hike.pct, ratePeriod: `${CADENCE_LABEL[selected.cadence].toLowerCase()} bill` } : {}) } : {}),
    ...(lv ? { competitor: comp, competitorName: f.competitorName.trim() } : {}), ...(AMT.test(f.target) ? { target: f.target } : {}) }) : [];
  const won = AMT.test(current) && AMT.test(result) ? savings(current, result) : null;
  const logged = money.negotiations.length;
  function log() {
    if (!won?.won) return;
    moneyActions.addNegotiation({ vendor: f.vendor.trim(), category: f.category, currency, oldMonthly: current, newMonthly: result, at: today() });
    triggerHaptic("success");
    notify({ message: `Saved ${m(won.monthly, currency)} a month. Sweep it into a goal jar.`, href: "/money?tab=goals", hrefLabel: "Goal jars" });
    setStep(1); setF({ ...f, result: "" });
  }
  return (
    <Card className="rounded-3xl">
      <SectionHeader title="Lower my bill" description="You make the call. Overbill prepares what to say and keeps the savings. Nothing is sent for you." />
      <div className="space-y-5 p-4 sm:p-6">
        {/* Picking a bill and a price is the real first step: once those are in, step 1 counts as done. */}
        <StepProgress done={step - 1 + (step === 1 && f.vendor.trim() && AMT.test(current) ? 1 : 0)} total={4} label="Lower my bill progress" />
        <ol className="flex gap-2 text-xs" aria-label="Steps">{["Bill", "Leverage", "Script", "Result"].map((l, i) => <li key={l} className={step === i + 1 ? "font-semibold text-foreground" : "text-muted-foreground"}>{i + 1}. {l}</li>)}</ol>
        {step === 1 && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Pick one of your bills" htmlFor="nw-pick"><select id="nw-pick" className={fieldClass} value={pick} onChange={(e) => choose(e.target.value)}><option value="">Type one below instead</option>{candidates.map((s) => <option key={s.key} value={s.key}>{s.name} · {m(monthlyOf(s), s.currency)}/mo</option>)}</select></Field>
            <Field label="Provider" htmlFor="nw-vendor"><input id="nw-vendor" className={fieldClass} maxLength={80} value={f.vendor} onChange={(e) => { setPick(""); setF({ ...f, vendor: e.target.value }); }} /></Field>
            <Field label="Kind of bill" htmlFor="nw-cat"><select id="nw-cat" className={fieldClass} value={f.category} onChange={set("category")}>{NEG_CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></Field>
            <Field label={`What you pay now, per month (${currency})`} htmlFor="nw-cur" hint="Yearly bills: divide by 12."><input id="nw-cur" inputMode="decimal" className={fieldClass} value={f.current} onChange={set("current")} /></Field>
            <div className="sm:col-span-2"><Button variant="primary" type="button" disabled={!f.vendor.trim() || !AMT.test(current)} onClick={() => setStep(2)}>Next</Button></div>
          </div>
        )}
        {step === 2 && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="A competitor's offer (optional)" htmlFor="nw-cn" hint="Check a price-comparison site or the provider's own page for the same speed, data or cover."><input id="nw-cn" className={fieldClass} placeholder="Name" maxLength={60} value={f.competitorName} onChange={set("competitorName")} /></Field>
            <Field label="Their price per month" htmlFor="nw-comp"><input id="nw-comp" inputMode="decimal" className={fieldClass} value={f.competitor} onChange={set("competitor")} /></Field>
            <Field label="Your target price (optional)" htmlFor="nw-target"><input id="nw-target" inputMode="decimal" className={fieldClass} value={f.target} onChange={set("target")} /></Field>
            <p className="self-end text-sm" data-testid="leverage">{lv ? (lv.cheaper ? <>They are <strong>{m(lv.monthly, currency)}</strong> a month ({lv.pct}%) cheaper. That is <strong>{m(lv.yearly, currency)}</strong> a year of leverage.</> : "That offer is not cheaper than what you pay, so it is weak leverage.") : "Add their price to see the gap."}</p>
            <div className="flex gap-2 sm:col-span-2"><Button type="button" onClick={() => setStep(1)}>Back</Button><Button variant="primary" type="button" onClick={() => setStep(3)}>Next</Button></div>
          </div>
        )}
        {step === 3 && (
          <div className="space-y-3">
            {selected?.source === "bills" && <p className="rounded-xl bg-accent/50 p-3 text-xs text-muted-foreground">From your saved bills: {selected.series.length} bill{selected.series.length === 1 ? "" : "s"} since {selected.series[0]?.date}{selected.hike ? ` · price rose ${selected.hike.pct}% from ${m(selected.hike.prior.toFixed(2), currency)} to ${m(selected.hike.current.toFixed(2), currency)} per ${CADENCE_LABEL[selected.cadence].toLowerCase()} bill` : " · no price rise found in the saved series"}. Add a competitor offer in Leverage for a direct price comparison.</p>}
            <ol className="space-y-2 text-sm">{script.map((s, i) => <li key={i} className="rounded-xl bg-muted/60 p-4">{s.replace(/^\d\. /, "")}</li>)}</ol>
            <div className="flex flex-wrap gap-2"><Button type="button" onClick={() => setStep(2)}>Back</Button>
              <Button type="button" onClick={() => void copySensitive(script.join("\n\n")).then(() => { triggerHaptic("light"); notify({ message: "Script copied. You are ready for the call." }); })}><Copy className="size-4" aria-hidden />Copy script</Button>
              <Button variant="primary" type="button" onClick={() => setStep(4)}>I made the call</Button></div>
          </div>
        )}
        {step === 4 && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="New price per month" htmlFor="nw-res" hint="Enter what they agreed. Leave it if they said no."><input id="nw-res" inputMode="decimal" className={fieldClass} value={f.result} onChange={set("result")} /></Field>
            <p className="self-end text-sm" data-testid="result">{won ? (won.won ? <>You save <strong>{m(won.monthly, currency)}</strong> a month, <strong>{m(won.yearly, currency)}</strong> in the first year ({won.pct}%).</> : "That is not lower than what you pay now.") : ""}</p>
            <div className="flex gap-2 sm:col-span-2"><Button type="button" onClick={() => setStep(3)}>Back</Button><Button variant="primary" type="button" disabled={!won?.won} onClick={log}><Check className="size-4" aria-hidden />Save the win</Button></div>
          </div>
        )}
        {logged > 0 && <p className="flex items-center gap-2 text-xs text-muted-foreground"><PiggyBank className="size-4" aria-hidden />{logged} negotiated bill{logged === 1 ? "" : "s"} logged.</p>}
      </div>
    </Card>
  );
}
