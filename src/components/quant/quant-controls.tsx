"use client";
import { useDeferredValue, useMemo, useState } from "react";
import { RotateCcw } from "lucide-react";
import { Button, Disclosure, fieldClass, Pill, Toggle } from "@/components/ui";
import { InfoTip } from "@/components/ui/info-tip";
import { SelectMenu } from "@/components/ui/select-menu";
import { Group, Segmented } from "@/components/settings-parts";
import { actions, useAppState } from "@/lib/data/store";
import { notify } from "@/lib/toast";
import { cn } from "@/lib/cn";
import {
  checkNumber, defaultQuant, DETECTORS, describeTolerance, normalizeQuant, PANELS, PRESET_INFO, PRESET_PARAMS, PRESETS, BENFORD_MIN_LINES, ruleSource,
  type FieldKind, type QuantOverride, type QuantParams, type QuantPreset, type QuantSettings, type Tolerance,
} from "@/lib/audit/quant-config";
import { previewImpact } from "@/lib/audit/quant-impact";

/** Which preset the current numbers are exactly equal to, if any. */
export const matchPreset = (p: QuantParams): QuantPreset | null => PRESETS.find((id) => JSON.stringify(PRESET_PARAMS[id]) === JSON.stringify(p)) ?? null;

/** Typed text for each numeric box, with the reason it is refused (if it is). Nothing is saved while any box is refused. */
export type Raw = Record<string, { text: string; err: string | null }>;

/** A number box that only passes on a value that passes the rules. A refused value stays on screen with its reason. */
export function NumBox({ id, label, value, kind, raw, setRaw, onCommit, suffix, hint }: {
  id: string; label: string; value: number; kind: FieldKind; raw: Raw; setRaw: (f: (r: Raw) => Raw) => void; onCommit: (n: number) => void; suffix?: string; hint?: string;
}) {
  const shown = raw[id]?.text ?? String(value), err = raw[id]?.err ?? null;
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium">{label}</label>
      <div className="flex items-center gap-2">
        <input id={id} inputMode="decimal" autoComplete="off" aria-invalid={err ? true : undefined} aria-describedby={err ? `${id}-err` : hint ? `${id}-hint` : undefined} className={cn(fieldClass, "w-28", err && "border-bad")} value={shown}
          onChange={(e) => { const text = e.target.value, bad = checkNumber(text, kind); setRaw((r) => ({ ...r, [id]: { text, err: bad } })); if (!bad) onCommit(Number(text)); }}
          onBlur={() => { if (!err) setRaw((r) => { const { [id]: _drop, ...rest } = r; return rest; }); }} />
        {suffix && <span className="text-sm text-muted-foreground">{suffix}</span>}
      </div>
      {err ? <p id={`${id}-err`} role="alert" className="mt-1 text-xs text-bad">{err}</p> : hint && <p id={`${id}-hint`} className="mt-1 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** "Lower of X% or Y cents", twice: once for being billed too much, once for too little. */
export function ToleranceEditor({ idPrefix, upper, lower, onChange, raw, setRaw }: { idPrefix: string; upper: Tolerance; lower: Tolerance; onChange: (next: { upper: Tolerance; lower: Tolerance }) => void; raw: Raw; setRaw: (f: (r: Raw) => Raw) => void }) {
  const side = (key: "upper" | "lower", t: Tolerance, title: string, about: string) => (
    <div className="px-4 py-3.5">
      <p className="flex items-center gap-1 text-[0.9375rem] font-semibold">{title}<InfoTip label={title}>{about}</InfoTip></p>
      <p className="mt-0.5 text-sm text-muted-foreground">Currently {describeTolerance(t)}.</p>
      <div className="mt-3 flex flex-wrap gap-4">
        <NumBox id={`${idPrefix}-${key}-pct`} label="Percent of the figure" suffix="%" value={t.pct} kind="pct" raw={raw} setRaw={setRaw} onCommit={(pct) => onChange({ upper, lower, [key]: { ...t, pct } })} />
        <NumBox id={`${idPrefix}-${key}-cap`} label="Never more than" suffix="cents" value={t.cap} kind="cents" raw={raw} setRaw={setRaw} onCommit={(cap) => onChange({ upper, lower, [key]: { ...t, cap } })} />
      </div>
    </div>
  );
  return (<>
    {side("upper", upper, "Billed too much", "Applies to the unit price, the quantity maths and the invoice total. A difference is only flagged when it is bigger than the LOWER of the percentage of the correct figure or the cent cap. 0 and 0 means exact to the cent.")}
    {side("lower", lower, "Billed too little", "The same rule for a bill that comes to less than its own figures support. Often a missing line or a changed plan rather than an overcharge.")}
  </>);
}

const SLACK = [{ id: "0", label: "0", desc: "No extra: a one-cent rounding gap is judged by the tolerance above." }, { id: "1", label: "1 cent", desc: "One extra minor unit is forgiven on every rounded line, tax and total." }, { id: "2", label: "2 cents", desc: "Two extra minor units are forgiven on every rounded line, tax and total." }] as const;

export function QuantControls() {
  const state = useAppState();
  const st = state.settings;
  const saved = useMemo(() => normalizeQuant(st.quant), [st.quant]);
  const [edit, setEdit] = useState<QuantSettings | null>(null);
  const [raw, setRaw] = useState<Raw>({});
  const draft = edit ?? saved;
  const p = draft.params;
  const matched = matchPreset(p);
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved) || (matched !== null && matched !== st.sensitivity);
  const blocked = Object.values(raw).some((r) => r.err);
  const set = (patch: Partial<QuantParams>) => setEdit({ ...draft, params: { ...p, ...patch } });
  const setPreset = (id: QuantPreset) => { setRaw({}); setEdit({ ...draft, params: structuredClone(PRESET_PARAMS[id]) }); };
  const sensitivity = matched ?? (st.sensitivity === "custom" ? "balanced" : st.sensitivity);

  // The what-if runs the real audit twice on this device, off the typing path so the form stays responsive.
  const settled = useDeferredValue(draft);
  const impact = useMemo(() => (dirty && !blocked ? previewImpact(state, settled, sensitivity) : null), [state, settled, dirty, blocked, sensitivity]);

  const apply = () => { actions.updateSettings({ quant: { ...draft, preset: matched ?? "custom" }, sensitivity }); setEdit(null); setRaw({}); notify({ message: "Audit controls applied." }); };
  const discard = () => { setEdit(null); setRaw({}); };
  const reset = () => { setRaw({}); setEdit({ ...defaultQuant(), overrides: draft.overrides, panels: draft.panels }); };

  const lookbackOptions = [{ value: "0", label: "All earlier bills" }, { value: "6", label: "Last 6 bills" }, { value: "12", label: "Last 12 bills" }, { value: "24", label: "Last 24 bills" }];

  return (
    <div className="space-y-10" data-testid="quant-controls">
      <Group title="Sensitivity" description="One tap sets every control below. Balanced suits most people.">
        <div className="p-4">
          <Segmented name="quant-preset" label="Sensitivity preset" value={matched ?? "custom"}
            options={[...PRESETS.map((id) => ({ id, label: PRESET_INFO[id].label, desc: PRESET_INFO[id].desc })), { id: "custom" as const, label: "Custom", desc: "You changed individual controls. Pick a preset to start from one again." }]}
            onChange={(id) => { if (id !== "custom") setPreset(id); }} />
          <div className="mt-4"><Button size="sm" onClick={reset}><RotateCcw className="size-4" aria-hidden />Reset to Balanced defaults</Button></div>
        </div>
        <div className="p-4" aria-live="polite" data-testid="quant-impact">
          <p className="flex items-center gap-1 text-[0.9375rem] font-semibold">What would change<InfoTip label="what would change">Before you apply anything, Overbill audits your existing bills with the new settings and counts how many would move. Nothing is saved until you press Apply.</InfoTip></p>
          {!dirty ? <p className="mt-1 text-sm text-muted-foreground">Change a control to see which of your bills would move.</p>
            : blocked ? <p className="mt-1 text-sm text-muted-foreground">Fix the highlighted box to see the effect.</p>
            : impact && <ImpactLine impact={impact} />}
        </div>
        {dirty && (
          <div className="flex flex-wrap justify-end gap-2 px-4 py-3">
            <Button onClick={discard}>Discard</Button>
            <Button variant="primary" disabled={blocked} onClick={apply}>Apply changes</Button>
          </div>
        )}
      </Group>

      <Group title="Tolerances" description="How much of a difference is forgiven before a bill is flagged. The lower of a percentage or a fixed number of cents.">
        <ToleranceEditor idPrefix="g" upper={p.upper} lower={p.lower} raw={raw} setRaw={setRaw} onChange={(n) => set(n)} />
        <div className="p-4">
          <p className="flex items-center gap-1 text-[0.9375rem] font-semibold">Rounding slack<InfoTip label="rounding slack">Extra cents forgiven on every rounded line, tax figure and total, on top of the tolerance. Useful for vendors that round each line separately.</InfoTip></p>
          <div className="mt-3"><Segmented name="slack" label="Rounding slack" value={String(p.slack) as "0" | "1" | "2"} options={SLACK} onChange={(v) => set({ slack: Number(v) as 0 | 1 | 2 })} /></div>
        </div>
      </Group>

      <Group title="Materiality" description="Ignore differences too small to chase.">
        <div className="px-4"><Toggle id="q-rounding" label="Ignore rounding under 0.10" description="A few cents of tax rounding will not flag a bill. It is still shown if the same vendor keeps doing it." checked={p.floor >= 10} onChange={(on) => { setRaw((r) => { const { "q-floor": _drop, ...rest } = r; return rest; }); set({ floor: on ? Math.max(10, p.floor) : 0 }); }} /></div>
        <div className="flex flex-wrap gap-4 px-4 py-4">
          <NumBox id="q-floor" label="Smallest amount worth flagging" suffix="cents" value={p.floor} kind="cents" raw={raw} setRaw={setRaw} onCommit={(floor) => set({ floor })} hint="0 turns the floor off. Findings worth less than this are left out." />
          <NumBox id="q-repeat" label="…unless it happens on" suffix="bills in a row" value={p.repeatN || 3} kind="repeatN" raw={raw} setRaw={setRaw} onCommit={(repeatN) => set({ repeatN })} hint="A small difference that keeps coming back from the same vendor is shown anyway." />
        </div>
        <div className="px-4"><Toggle id="q-repeat-on" label="Still show small amounts that keep repeating" description="Only matters when the floor above is more than 0." checked={p.repeatN > 0} onChange={(on) => set({ repeatN: on ? 3 : 0 })} /></div>
      </Group>

      <Group title="Checks you can switch" description="Each one is a separate pattern check. Turning one off means it never flags anything.">
        <div className="px-4"><Toggle id="q-dup" label="Duplicate date-window matching" description={`Same vendor and amount, different invoice number, within ${p.dupDays} day${p.dupDays === 1 ? "" : "s"}.`} checked={p.duplicateWindow} onChange={(duplicateWindow) => set({ duplicateWindow })} /></div>
        <div className="px-4"><Toggle id="q-cadence" label="Payment-term and cadence shift" description="Payment terms that change from what the vendor usually gives." checked={p.cadenceShift} onChange={(cadenceShift) => set({ cadenceShift })} /></div>
        <div className="px-4"><Toggle id="q-round" label="Round-number and cent-ending check" description="A suddenly round lump sum from a vendor that normally bills to the cent." checked={p.roundNumber} onChange={(roundNumber) => set({ roundNumber })} /></div>
        <div className="px-4"><Toggle id="q-benford" label="Benford’s Law digit check" description={`Compares the first digits of a vendor's line amounts with the natural pattern. Only runs with ${BENFORD_MIN_LINES} or more line items from the vendor, because fewer say nothing.`} checked={p.benford} onChange={(benford) => set({ benford })} /></div>
      </Group>

      <Disclosure title="Advanced quant parameters" subtitle="Statistical windows, sensitivity sliders and every detector">
        <div className="space-y-8" data-testid="quant-advanced">
          <section aria-label="Statistical baseline" className="space-y-5">
            <div>
              <p className="mb-1.5 flex items-center gap-1 text-sm font-medium">Rolling baseline<InfoTip label="rolling baseline">How many of the vendor’s earlier bills count as “normal”. A shorter window follows recent prices; All is steadier but slower to adapt.</InfoTip></p>
              <SelectMenu id="q-lookback" label="Rolling baseline" className="w-56 max-w-full" value={String(p.lookback)} options={lookbackOptions} onChange={(v) => set({ lookback: Number(v) as QuantParams["lookback"] })} />
            </div>
            <NumBox id="q-minhist" label="Earlier bills needed before statistical alerts" suffix="bills (3 or more)" value={p.minHistory} kind="minHistory" raw={raw} setRaw={setRaw} onCommit={(minHistory) => set({ minHistory })} hint="Too few bills make a statistic meaningless, so the statistical checks wait." />
            <div>
              <label htmlFor="q-mad" className="mb-1.5 flex items-center gap-1 text-sm font-medium">Robust outlier multiplier: {p.madK.toFixed(1)}<InfoTip label="outlier multiplier">How far above the vendor’s median bill a total must sit, in robust deviations (median / MAD), before it counts as an outlier. Lower flags more; higher flags only the extreme.</InfoTip></label>
              <input id="q-mad" type="range" min={2} max={4} step={0.1} value={p.madK} onChange={(e) => set({ madK: Number(Number(e.target.value).toFixed(1)) })} className="w-full max-w-sm accent-primary" aria-valuetext={`${p.madK.toFixed(1)}`} />
              <p className="mt-1 text-xs text-muted-foreground">2.0 is jumpy, 4.0 is calm. Balanced uses 3.5.</p>
            </div>
            <div>
              <label htmlFor="q-creep" className="mb-1.5 flex items-center gap-1 text-sm font-medium">Change-point and rate-creep sensitivity: {p.creep} of 5<InfoTip label="rate-creep sensitivity">How early a lasting step up or a slow creep in price is called. Higher notices smaller shifts sooner (and is wrong more often); lower waits for a clear pattern.</InfoTip></label>
              <input id="q-creep" type="range" min={1} max={5} step={1} value={p.creep} onChange={(e) => set({ creep: Number(e.target.value) })} className="w-full max-w-sm accent-primary" aria-valuetext={`${p.creep} of 5`} />
              <p className="mt-1 text-xs text-muted-foreground">1 waits for a clear pattern, 5 calls small shifts early.</p>
            </div>
            <NumBox id="q-dupdays" label="Duplicate window" suffix="days" value={p.dupDays} kind="dupDays" raw={raw} setRaw={setRaw} onCommit={(dupDays) => set({ dupDays })} hint="How many days apart two same-amount bills can be and still look like a duplicate." />
          </section>

          <section aria-label="Detectors">
            <h3 className="text-sm font-semibold">Detectors</h3>
            <p className="text-sm text-muted-foreground">Every statistical and forensic module. Statistical ones also wait for the minimum number of earlier bills.</p>
            <div className="mt-2 divide-y divide-border rounded-xl bg-muted/40 px-4">
              {DETECTORS.map((d) => <Toggle key={d.id} id={`q-det-${d.id}`} label={d.label} description={d.about} checked={p.detectors[d.id] !== false} onChange={(on) => set({ detectors: { ...p.detectors, [d.id]: on } })} />)}
            </div>
          </section>

          <section aria-label="Analysis panels">
            <h3 className="text-sm font-semibold">Level 1 to 8 analysis panels</h3>
            <p className="text-sm text-muted-foreground">These explain a bill inside Audit proof. They never create a finding, so hiding one changes what you see, not what is flagged.</p>
            <div className="mt-2 divide-y divide-border rounded-xl bg-muted/40 px-4">
              {PANELS.map((d) => <Toggle key={d.id} id={`q-panel-${d.id}`} label={d.label} description={d.about} checked={draft.panels[d.id] !== false} onChange={(on) => setEdit({ ...draft, panels: { ...draft.panels, [d.id]: on } })} />)}
            </div>
          </section>
        </div>
      </Disclosure>
    </div>
  );
}

function ImpactLine({ impact }: { impact: ReturnType<typeof previewImpact> }) {
  if (!impact.changed) return <p className="mt-1 text-sm text-muted-foreground">No change: all {impact.bills} of your bills keep their verdict.</p>;
  const n = (x: number) => String(x);
  return (
    <div className="mt-2 space-y-1 text-sm">
      <p><span className="font-semibold">{n(impact.changed)}</span> of {impact.bills} bill{impact.bills === 1 ? "" : "s"} would change.</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-muted-foreground">
        <dt className="font-medium text-foreground">Likely error</dt><dd>{n(impact.likelyError.into)} in, {n(impact.likelyError.out)} out</dd>
        <dt className="font-medium text-foreground">Review needed</dt><dd>{n(impact.review.into)} in, {n(impact.review.out)} out</dd>
      </dl>
    </div>
  );
}

/** One vendor's or one category's own rules. Anything not turned on follows the workspace setting. */
export function OverrideEditor({ id, scope, value, global, onChange }: { id: string; scope: string; value: QuantOverride; global: QuantParams; onChange: (next: QuantOverride) => void }) {
  const [raw, setRaw] = useState<Raw>({});
  const tol = value.upper || value.lower;
  const hasOwn = Object.keys(value).length > 0;
  return (
    <div className="space-y-1" data-testid={`override-${id}`}>
      <p className="px-0 py-1 text-sm text-muted-foreground">{hasOwn ? `${scope} uses its own rules for what is switched on below. Everything else follows Settings.` : `${scope} follows the workspace rules in Settings. Switch one on to give ${scope.toLowerCase()} its own.`}</p>
      <Toggle id={`${id}-tol`} label="Own tolerances" description={tol ? `Too much: ${describeTolerance(value.upper ?? global.upper)}. Too little: ${describeTolerance(value.lower ?? global.lower)}.` : `Workspace: ${describeTolerance(global.upper)} / ${describeTolerance(global.lower)}.`} checked={!!tol}
        onChange={(on) => { const { upper: _u, lower: _l, slack: _s, ...rest } = value; onChange(on ? { ...rest, upper: global.upper, lower: global.lower } : rest); }} />
      {tol && <div className="mb-2 divide-y divide-border rounded-xl bg-muted/40"><ToleranceEditor idPrefix={id} upper={value.upper ?? global.upper} lower={value.lower ?? global.lower} raw={raw} setRaw={setRaw} onChange={(n) => onChange({ ...value, ...n })} /></div>}
      <Toggle id={`${id}-dup`} label="Own duplicate window" description={value.dupDays !== undefined ? `${value.dupDays} days.` : `Workspace: ${global.dupDays} days.`} checked={value.dupDays !== undefined} onChange={(on) => { const { dupDays: _d, ...rest } = value; onChange(on ? { ...rest, dupDays: global.dupDays } : rest); }} />
      {value.dupDays !== undefined && <div className="mb-2 px-1"><NumBox id={`${id}-dupdays`} label="Days" suffix="days" value={value.dupDays} kind="dupDays" raw={raw} setRaw={setRaw} onCommit={(dupDays) => onChange({ ...value, dupDays })} /></div>}
      <Toggle id={`${id}-creep`} label="Own drift sensitivity" description={value.creep !== undefined ? `${value.creep} of 5.` : `Workspace: ${global.creep} of 5.`} checked={value.creep !== undefined} onChange={(on) => { const { creep: _c, ...rest } = value; onChange(on ? { ...rest, creep: global.creep } : rest); }} />
      {value.creep !== undefined && <div className="mb-2 px-1"><input aria-label="Drift sensitivity" type="range" min={1} max={5} step={1} value={value.creep} onChange={(e) => onChange({ ...value, creep: Number(e.target.value) })} className="w-full max-w-sm accent-primary" /></div>}
      {hasOwn && <div className="pt-1"><Button size="sm" disabled={Object.values(raw).some((r) => r.err)} onClick={() => onChange({})}><RotateCcw className="size-4" aria-hidden />Use workspace rules</Button></div>}
    </div>
  );
}

type Scope = "vendors" | "categories";
/** Reads and writes one vendor's or category's override inside the stored settings. An empty override is removed, not kept as `{}`. */
export function useOverride(scope: Scope, key: string) {
  const st = useAppState().settings;
  const q = normalizeQuant(st.quant);
  const value = q.overrides[scope][key] ?? {};
  const save = (next: QuantOverride) => {
    const map = { ...q.overrides[scope] };
    if (Object.keys(next).length) map[key] = next; else delete map[key];
    actions.updateSettings({ quant: { ...q, overrides: { ...q.overrides, [scope]: map } } });
  };
  return { value, save, global: q.params, has: Object.keys(value).length > 0 };
}

/** The rules a vendor would follow if it had none of its own: the workspace setting, then its category's override. */
function inheritedFor(q: QuantSettings, category: string): QuantParams { return { ...q.params, ...(q.overrides.categories[category] ?? {}) }; }

/** Says whether a vendor follows the workspace rules or has its own (its own, or its category's). Shows nothing for the plain case. */
export function RulesBadge({ vendor }: { vendor: { id: string; category: string } }) {
  const q = normalizeQuant(useAppState().settings.quant);
  const source = ruleSource(q, vendor.id, vendor.category);
  if (source === "global") return null;
  return <Pill tone="neutral">{source === "vendor" ? "Custom rules" : "Category rules"}</Pill>;
}

/** On the vendor page: this vendor's own tolerances, duplicate window and drift sensitivity, or "uses workspace rules". */
export function VendorRules({ vendor }: { vendor: { id: string; name: string; category: string } }) {
  const o = useOverride("vendors", vendor.id);
  const q = normalizeQuant(useAppState().settings.quant);
  const source = ruleSource(q, vendor.id, vendor.category);
  const inherited = inheritedFor(q, vendor.category);
  return (
    <Disclosure title="Audit rules for this vendor" subtitle={source === "vendor" ? "Uses its own rules" : source === "category" ? `Follows the ${vendor.category} category rules` : "Uses the workspace rules"} aside={source !== "global" ? <Pill tone="neutral">{source === "vendor" ? "Custom" : "Category"}</Pill> : undefined}>
      <OverrideEditor id={`v-${vendor.id}`} scope={vendor.name} value={o.value} global={inherited} onChange={o.save} />
    </Disclosure>
  );
}

/** On the vendor list: rules shared by every vendor in one category. A vendor's own override still wins. */
export function CategoryRules() {
  const state = useAppState();
  const cats = useMemo<string[]>(() => [...new Set<string>(state.vendors.map((v) => v.category))].sort(), [state.vendors]);
  const [picked, setPicked] = useState("");
  const q = normalizeQuant(state.settings.quant);
  const cat = cats.includes(picked) ? picked : cats[0] ?? "";
  const o = useOverride("categories", cat);
  const custom = Object.keys(q.overrides.categories).filter((c) => cats.includes(c)).length;
  if (!cats.length) return null;
  return (
    <Disclosure className="mb-4" title="Audit rules by category" subtitle={custom ? `${custom} categor${custom === 1 ? "y has" : "ies have"} its own rules` : "Every category follows the workspace rules"}>
      <div className="space-y-4">
        <SelectMenu label="Category" className="w-56 max-w-full" value={cat} onChange={setPicked} options={cats.map((c) => ({ value: c, label: q.overrides.categories[c] ? `${c} (own rules)` : c }))} />
        <OverrideEditor key={cat} id={`c-${cat}`} scope={`The ${cat} category`} value={o.value} global={q.params} onChange={o.save} />
      </div>
    </Disclosure>
  );
}
