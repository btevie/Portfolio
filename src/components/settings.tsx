"use client";
import { useEffect, useState } from "react";
import { Download, RotateCcw, Trash2 } from "lucide-react";
import { LayoutGroup, MotionConfig, motion } from "motion/react";
import { toast as sonner } from "sonner";
import { RULE_META } from "@/lib/audit/engine";
import { actions, useAppState } from "@/lib/data/store";
import type { Currency, RuleId, Sensitivity } from "@/lib/types";
import { PageHeader } from "@/components/ui";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { Toaster } from "@/components/ui/sonner";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { cn } from "@/lib/cn";

const SENS: { id: Sensitivity; label: string; desc: string }[] = [
  { id: "relaxed", label: "Relaxed", desc: "Only larger changes are flagged (thresholds ×1.5)." },
  { id: "balanced", label: "Balanced", desc: "5% informational, 10% investigate, 20% high priority." },
  { id: "strict", label: "Strict", desc: "Smaller changes are flagged (thresholds ×0.6)." },
];

const SECTIONS = [
  { id: "profile", label: "Profile" },
  { id: "currency", label: "Currency" },
  { id: "monitoring", label: "Monitoring" },
  { id: "checks", label: "Audit checks" },
  { id: "privacy", label: "Privacy" },
  { id: "data", label: "Data" },
] as const;

function Section({ id, title, description, children }: { id: string; title: string; description?: string; children: React.ReactNode }) {
  return (
    <motion.section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-32 lg:scroll-mt-8" initial={{ opacity: 0, y: 12 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, margin: "0px 0px -10% 0px" }} transition={{ duration: 0.35, ease: "easeOut" }}>
      <Card>
        <CardHeader className="border-b">
          <CardTitle id={`${id}-title`} className="text-[15px] font-semibold">{title}</CardTitle>
          {description && <CardDescription>{description}</CardDescription>}
        </CardHeader>
        <CardContent>{children}</CardContent>
      </Card>
    </motion.section>
  );
}

export function SettingsView() {
  const s = useAppState();
  // Edits are kept as a draft over the stored profile, so the form shows persisted values once the store hydrates.
  const [draft, setDraft] = useState<Partial<typeof s.user>>({});
  const profile = { name: draft.name ?? s.user.name, company: draft.company ?? s.user.company, email: draft.email ?? s.user.email };
  const [confirm, setConfirm] = useState<null | "reset" | "clear">(null);
  const [active, setActive] = useState<string>(SECTIONS[0].id);
  const st = s.settings;
  const dirty = profile.name !== s.user.name || profile.company !== s.user.company || profile.email !== s.user.email;
  const toast = (m: string) => sonner.success(m);

  // Highlight the section currently in view in the sub-navigation.
  useEffect(() => {
    const els = SECTIONS.map((x) => document.getElementById(x.id)).filter((e): e is HTMLElement => !!e);
    const io = new IntersectionObserver(
      (entries) => { const v = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0]; if (v) setActive(v.target.id); },
      { rootMargin: "-120px 0px -60% 0px" },
    );
    els.forEach((e) => io.observe(e));
    return () => io.disconnect();
  }, []);

  const toggleRule = (id: RuleId, on: boolean) => { actions.updateSettings({ disabledRules: on ? st.disabledRules.filter((r) => r !== id) : [...st.disabledRules, id] }); toast(`${RULE_META.find((r) => r.id === id)?.name ?? "Check"} ${on ? "enabled" : "disabled"}.`); };

  function exportData() {
    const blob = new Blob([JSON.stringify({ ...s, exportedAt: new Date().toISOString() }, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = "overbill-export.json"; a.click();
    URL.revokeObjectURL(a.href);
    toast("Exported your data as JSON.");
  }

  function goTo(id: string) {
    document.getElementById(id)?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
    setActive(id);
  }

  const dataRows = [
    { title: "Export JSON", desc: "Download a copy of everything stored here.", btn: <Button variant="outline" onClick={exportData}><Download aria-hidden />Export JSON</Button> },
    { title: "Restore demo data", desc: "Replace your data with the fictional demo set. Profile and settings are kept.", btn: <Button variant="outline" onClick={() => setConfirm("reset")}><RotateCcw aria-hidden />Restore demo data</Button> },
    { title: "Clear all data", desc: "Permanently remove every invoice, vendor and recovery record. Export first.", btn: <Button variant="destructive" onClick={() => setConfirm("clear")}><Trash2 aria-hidden />Clear all data</Button> },
  ];

  return (
    <MotionConfig reducedMotion="user">
      <PageHeader title="Settings" description="Changes are saved to this browser immediately." />

      <div className="lg:grid lg:grid-cols-[11rem_minmax(0,1fr)] lg:gap-8">
        <nav aria-label="Settings sections" className="sticky top-14 z-20 -mx-4 mb-5 overflow-x-auto border-b border-line bg-canvas px-4 py-2 sm:-mx-6 sm:px-6 lg:top-8 lg:mx-0 lg:mb-0 lg:self-start lg:overflow-visible lg:border-0 lg:bg-transparent lg:p-0">
          <LayoutGroup>
            <ul className="flex gap-1 lg:flex-col">
              {SECTIONS.map((x) => (
                <li key={x.id} className="shrink-0">
                  <a href={`#${x.id}`} onClick={(e) => { e.preventDefault(); goTo(x.id); }} aria-current={active === x.id ? "true" : undefined}
                    className={cn("relative block rounded-md px-3 py-1.5 text-[13px] font-medium whitespace-nowrap transition-colors duration-150", active === x.id ? "text-primary" : "text-muted hover:text-ink")}>
                    {active === x.id && <motion.span layoutId="settings-nav-pill" transition={{ type: "spring", stiffness: 500, damping: 38 }} className="absolute inset-0 rounded-md bg-primary-soft" />}
                    <span className="relative">{x.label}</span>
                  </a>
                </li>
              ))}
            </ul>
          </LayoutGroup>
        </nav>

        <div className="max-w-3xl min-w-0 space-y-6">
          <Section id="profile" title="Account profile" description="Used to sign dispute notes. Not shared with anyone.">
            <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); actions.updateUser(profile); setDraft({}); toast("Profile saved."); }}>
              <div className="grid gap-1.5"><Label htmlFor="p-name">Name</Label><Input id="p-name" value={profile.name} onChange={(e) => setDraft({ ...profile, name: e.target.value })} /></div>
              <div className="grid gap-1.5"><Label htmlFor="p-company">Company</Label><Input id="p-company" value={profile.company} onChange={(e) => setDraft({ ...profile, company: e.target.value })} /></div>
              <div className="grid gap-1.5"><Label htmlFor="p-email">Email</Label><Input id="p-email" type="email" value={profile.email} onChange={(e) => setDraft({ ...profile, email: e.target.value })} /></div>
              <div className="flex items-end gap-3">
                <Button type="submit">Save profile</Button>
                {dirty && <span className="text-xs text-muted">Unsaved changes</span>}
              </div>
            </form>
          </Section>

          <Section id="currency" title="Currency" description="Default for new invoices and for dashboard totals. Amounts are never converted between currencies.">
            <div className="grid max-w-xs gap-1.5">
              <Label htmlFor="currency">Preferred currency</Label>
              <select id="currency" className="h-8 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50" value={st.currency} onChange={(e) => { actions.updateSettings({ currency: e.target.value as Currency }); toast(`Currency set to ${e.target.value}.`); }}>
                <option value="EUR">Euro (EUR)</option><option value="USD">US dollar (USD)</option><option value="GBP">Pound sterling (GBP)</option>
              </select>
            </div>
          </Section>

          <Section id="monitoring" title="Monitoring sensitivity" description="How readily price increases are flagged. Usage-based vendors always get wider tolerances.">
            <RadioGroup aria-label="Monitoring sensitivity" value={st.sensitivity} onValueChange={(v) => { const o = SENS.find((x) => x.id === v)!; actions.updateSettings({ sensitivity: o.id }); toast(`Sensitivity set to ${o.label.toLowerCase()}.`); }} className="grid gap-3 sm:grid-cols-3">
              {SENS.map((o) => (
                <Label key={o.id} htmlFor={`sens-${o.id}`} className={cn("cursor-pointer items-start gap-3 rounded-lg border p-3.5 font-normal transition-colors", st.sensitivity === o.id ? "border-primary bg-primary-soft" : "hover:bg-canvas")}>
                  <RadioGroupItem id={`sens-${o.id}`} value={o.id} aria-label={`${o.label}. ${o.desc}`} className="mt-0.5" />
                  <span><span className="block text-sm font-semibold">{o.label}</span><span className="mt-1 block text-xs text-muted">{o.desc}</span></span>
                </Label>
              ))}
            </RadioGroup>
          </Section>

          <Section id="checks" title="Audit checks" description={`${RULE_META.length - st.disabledRules.length} of ${RULE_META.length} checks active. Turn off a check to stop it producing findings.`}>
            <div>
              {RULE_META.map((r, i) => (
                <div key={r.id}>
                  {i > 0 && <Separator />}
                  <div className="flex items-center justify-between gap-6 py-3">
                    <div><Label htmlFor={`rule-${r.id}`} className="text-sm font-medium">{r.name}</Label><p className="text-[13px] text-muted">{r.description}</p></div>
                    <Switch id={`rule-${r.id}`} aria-label={r.name} checked={!st.disabledRules.includes(r.id)} onCheckedChange={(on) => toggleRule(r.id, on)} />
                  </div>
                </div>
              ))}
            </div>
          </Section>

          <Section id="privacy" title="Privacy">
            <ul className="list-disc space-y-1.5 pl-5 text-sm text-muted"><li>Uploaded files are read in your browser and discarded; they are never stored or sent anywhere.</li><li>Extracted fields are kept in this browser&apos;s local storage only.</li><li>Overbill never emails vendors, connects to banks or initiates payments.</li></ul>
          </Section>

          <Section id="data" title="Data management" description={`${s.invoices.length} invoices · ${s.vendors.length} vendors · ${s.recovery.length} recovery records on this device.`}>
            <div>
              {dataRows.map((r, i) => (
                <div key={r.title}>
                  {i > 0 && <Separator />}
                  <div className="flex flex-wrap items-center justify-between gap-3 py-4">
                    <div><p className="text-sm font-medium">{r.title}</p><p className="text-[13px] text-muted">{r.desc}</p></div>
                    {r.btn}
                  </div>
                </div>
              ))}
            </div>
          </Section>
        </div>
      </div>

      <Toaster theme="light" position="bottom-right" />

      <AlertDialog open={confirm === "reset"} onOpenChange={(o) => !o && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Restore demo data?</AlertDialogTitle><AlertDialogDescription>This replaces all invoices, vendors, recovery records and decisions with the original fictional demo set. Your profile and settings are kept.</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={() => { actions.resetDemo(); toast("Demo data restored."); }}>Restore demo data</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={confirm === "clear"} onOpenChange={(o) => !o && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Clear all data?</AlertDialogTitle><AlertDialogDescription>This permanently removes every invoice, vendor, contract rate and recovery record from this browser. Export first if you want a copy. You can restore the demo set afterwards.</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction variant="destructive" onClick={() => { actions.clearAll(); toast("All data cleared."); }}>Clear everything</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </MotionConfig>
  );
}
