"use client";
import { ForensicToggle } from "@/components/forensic-setting";
import { useAudited } from "@/lib/data/hooks";
import { overrideNote, ruleStats } from "@/lib/override-stats";
import { HiddenWords } from "@/components/hidden-words";
import { BackupExtras } from "@/components/insights/backup-extras";
import { MutedChecks } from "@/components/insights/muted-checks";
import Link from "next/link";
import { downloadBlob } from "@/lib/download";
import { subActions } from "@/lib/subs/store";
import { workspaceFile } from "@/lib/guard/sovereignty";
import { getMoneyState } from "@/lib/money/store";
import { leverageSnapshot } from "@/lib/leverage-store";
import { markBackedUp, useBackupAge } from "@/lib/backup";
import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AlarmClock, ArrowLeft, Bell, CalendarClock, Download, FileText, FlaskConical, Keyboard, KeyRound, LifeBuoy, MessageCircle, ScrollText, ShieldCheck, SlidersHorizontal, Trash2, UserRound } from "lucide-react";
import { RULE_META } from "@/lib/audit/engine";
import { openShortcuts } from "@/components/shortcuts";
import { actions, hasOwnData, useAppState } from "@/lib/data/store";
import type { Currency, RuleId } from "@/lib/types";
import { CURRENCIES, currencyName } from "@/lib/currencies";
import { SelectMenu } from "@/components/ui/select-menu";
import { EncryptedBackup } from "@/components/encrypted-backup";
import { LockSettings } from "@/components/lock-settings";
import { ServerSecurity } from "@/components/server-security";
import { BillsByEmail, useEmailIntake } from "@/components/bills-by-email";
import { useUrlParam } from "@/lib/url-state";
import { notify } from "@/lib/toast";
import { setDensity, setRedact, useDensity, useRedact } from "@/lib/prefs";
import { DENSITY_OPTIONS } from "@/components/density-toggle";
import { FilteredExport, RestoreSnapshots } from "@/components/data-safety";
import { DataView } from "@/components/data-view";
import { SovereigntyCard } from "@/components/guard/sovereignty-card";
import { LocalAiHelp } from "@/components/local-ai-help";
import { localAiStatus, setLocalAi, useLocalAi } from "@/lib/extraction/local-ai";
import { setSound, useSound } from "@/lib/sound";
import { setTactile, useTactile } from "@/lib/haptics";
import { setBusinessTools, setCalm, useBusinessTools, useCalm } from "@/lib/prefs";
import { EraseDialog } from "@/components/erase-dialog";
import { FeedbackLink } from "@/components/feedback-link";
import { Button, Disclosure, Field, fieldClass, Modal, Toggle } from "@/components/ui";
import { DarkModeRow } from "@/components/theme-toggle";
import { cn } from "@/lib/cn";
import { InfoTip } from "@/components/ui/info-tip";
import { revealSetting, SettingsSearch } from "@/components/settings-search";
import { Group, menuRow, MenuRowBody, Row, Segmented, SettingsNav } from "@/components/settings-parts";
import { QuantControls } from "@/components/quant/quant-controls";
import { DiagnosticsPanel } from "@/components/diagnostics-panel";
import { WorkspaceGroup } from "@/components/workspace-group";
import { PlanGroup } from "@/components/plan-group";
import { subscribeLock, vaultEnabled } from "@/lib/data/vault-session";

const CURRENCY_OPTIONS = CURRENCIES.map((c) => ({ value: c, label: `${currencyName(c)} (${c})` }));

// The URL values stay as they were (?tab=monitoring still works); only the labels changed.
const TABS = [
  { value: "account", label: "Profile", icon: UserRound, group: "Account", about: "Name, picture and currency" },
  { value: "plan", label: "Plan", icon: KeyRound, group: "Account", about: "Your plan and licence key" },
  { value: "monitoring", label: "Checks", icon: SlidersHorizontal, group: "Bills", about: "What gets flagged, and how strictly" },
  { value: "reminders", label: "Reminders", icon: Bell, group: "Bills", about: "What shows in the notification bell" },
  { value: "privacy", label: "Privacy & data", icon: ShieldCheck, group: "Bills", about: "Backups, lock and deleting" },
] as const;
type Tab = (typeof TABS)[number]["value"];
/** "menu" is the list of sections. A phone shows it on its own; a wide screen shows it beside the profile. */
const VIEWS = ["menu", ...TABS.map((t) => t.value)] as const;

const MORE = [
  { href: "/help", label: "Help", icon: LifeBuoy },
  { href: "/privacy", label: "Privacy policy", icon: ScrollText },
  { href: "/terms", label: "Terms", icon: FileText },
];

function LocalAiGroup() {
  const on = useLocalAi();
  const [status, setStatus] = useState("");
  const change = async (v: boolean) => { setLocalAi(v); setStatus(v ? "Checking…" : ""); if (v) setStatus((await localAiStatus()).message); };
  return (
    <div>
    <Group title="AI helper for messy bills" description="Optional. Never sees medical documents.">
      <div className="px-4">
        <Toggle id="local-ai" checked={on} onChange={change} label="Let a helper on this computer try bills Overbill can't read" />
      </div>
      {on && <p role="status" className="px-4 py-3 text-sm text-muted-foreground">{status || "On. Needs the helper installed (steps below)."}</p>}
    </Group>
    <div className="mt-4 [&>div]:border-t-0 [&>div]:pt-0"><LocalAiHelp /></div>
    </div>
  );
}

/** Three facts about where the data is right now, so "your data stays here" is something you can see rather than a promise. */
function DataFacts({ invoices, sample }: { invoices: number; sample: number }) {
  const locked = useSyncExternalStore(subscribeLock, vaultEnabled, () => false);
  const backup = useBackupAge();
  const backupText = backup === undefined ? "Checking…" : backup === null ? "Never" : backup === 0 ? "Today" : `${backup} day${backup === 1 ? "" : "s"} ago`;
  return (
    <dl className="grid gap-5 border-b border-border pb-6 sm:grid-cols-3" data-testid="data-facts">
      <div><dt className="text-sm text-muted-foreground">Kept in this browser</dt><dd className="mt-0.5 text-sm font-medium">{invoices} invoice{invoices === 1 ? "" : "s"}{sample > 0 && (sample === invoices ? ", all sample data" : `, ${sample} of them sample data`)}</dd></div>
      <div><dt className="text-sm text-muted-foreground">Lock</dt><dd className="mt-0.5 text-sm font-medium">{locked ? "On, data is encrypted" : <>Off, data is not encrypted. <button type="button" onClick={() => document.querySelector('[data-testid="lock-settings"]')?.scrollIntoView({ behavior: "smooth", block: "center" })} className="cursor-pointer font-semibold text-primary underline">Turn on the lock</button></>}</dd></div>
      <div><dt className="text-sm text-muted-foreground">Last backup</dt><dd className="mt-0.5 text-sm font-medium">{backupText}{backup === null && invoices > sample && <>. <Link href="/data" className="font-semibold text-primary underline">Back up now</Link></>}</dd></div>
    </dl>
  );
}

export function SettingsView() {
  const s = useAppState();
  const { audits } = useAudited();
  const stats = useMemo(() => ruleStats(audits, s.decisions), [audits, s.decisions]);
  // Edits are kept as a draft over the stored profile, so the form shows persisted values once the store hydrates.
  const [draft, setDraft] = useState<Partial<typeof s.user>>({});
  const profile = { name: draft.name ?? s.user.name, company: draft.company ?? s.user.company, email: draft.email ?? s.user.email };
  const setProfile = (p: typeof profile) => setDraft(p);
  const [view, setView] = useUrlParam<Tab | "menu">("tab", VIEWS, "menu"); // the open section survives a refresh and can be linked
  const tab: Tab = view === "menu" ? "account" : view;
  const emailIntake = useEmailIntake();
  const current = TABS.find((t) => t.value === tab)!;
  const pushed = useRef(false);
  const [query, setQuery] = useState("");
  useEffect(() => { // "/settings#backup" links land on the backup tools
    if (window.location.hash !== "#backup") return;
    setView("privacy");
    const t = setTimeout(() => document.getElementById("backup")?.scrollIntoView(), 300);
    return () => clearTimeout(t);
  }, [setView]);
  // On a phone, opening a section is a step forward, so the browser's Back button returns to the list.
  const openSection = (v: Tab) => {
    if (view === "menu" && window.matchMedia("(max-width: 1023px)").matches) { window.history.pushState(window.history.state, "", window.location.href); pushed.current = true; }
    setView(v); window.scrollTo({ top: 0 });
  };
  const back = () => { if (pushed.current) { pushed.current = false; window.history.back(); } else setView("menu"); };
  const [confirm, setConfirm] = useState<null | "sample" | "clear">(null);
  const st = s.settings;
  const hasSample = s.invoices.some((i) => i.source === "demo");
  const loadSample = () => { actions.resetDemo(); setConfirm(null); saved("Sample data loaded."); };
  const saved = (message: string) => notify({ message });
  const density = useDensity();
  const redact = useRedact();
  const sound = useSound();
  const tactile = useTactile();
  const calm = useCalm();
  const business = useBusinessTools();
  const toggleRule = (id: RuleId, on: boolean) => { actions.updateSettings({ disabledRules: on ? st.disabledRules.filter((r) => r !== id) : [...st.disabledRules, id] }); saved(`Saved: ${RULE_META.find((r) => r.id === id)?.name} ${on ? "on" : "off"}.`); };
  const setReminder = (patch: Partial<typeof st.reminders>) => { actions.updateSettings({ reminders: { ...st.reminders, ...patch } }); saved("Saved."); };

  function exportData() {
    const blob = new Blob([workspaceFile(s, subActions.read(), getMoneyState(), leverageSnapshot())], { type: "application/json" });
    downloadBlob(blob, "overbill-export.json"); markBackedUp();
    saved("Exported your data as JSON.");
  }

  return (
    <>
      <header className={cn("mb-5", view !== "menu" && "max-lg:sr-only")}><h1 className="text-3xl font-semibold tracking-tight">Settings</h1></header>
      {view !== "menu" && (
        <div className="mb-5 lg:hidden">
          <button type="button" onClick={back} aria-label="Back to all settings" className="grid size-11 cursor-pointer place-items-center rounded-full bg-card outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-95"><ArrowLeft className="size-5" aria-hidden /></button>
          <div className="mt-1 flex flex-col items-center text-center">
            <span aria-hidden className="grid size-16 place-items-center rounded-full bg-card"><current.icon className="size-7 text-primary" /></span>
            <p className="mt-3 font-heading text-2xl font-semibold">{current.label}</p>
            <p className="text-sm text-muted-foreground">{current.about}</p>
          </div>
        </div>
      )}
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[20rem_minmax(0,1fr)] lg:gap-8">
        <div className={cn("grid min-w-0 gap-5", view !== "menu" && "max-lg:hidden")}>
          <SettingsSearch value={query} onChange={setQuery} links={MORE} onShortcuts={openShortcuts} onPick={(t, find) => { setQuery(""); openSection(t); revealSetting(find); }} />
          {!query.trim() && <>
          <SettingsNav items={TABS} value={tab} onChange={openSection} />
          <div>
            <p className="mb-2 px-1 text-sm text-muted-foreground">More</p>
            <ul className="divide-y divide-border rounded-xl bg-card">
              <li><DarkModeRow /></li>
              <li className="max-lg:hidden"><button type="button" onClick={openShortcuts} className={cn(menuRow, "w-full cursor-pointer rounded-none!")}><MenuRowBody icon={Keyboard} label="Keyboard shortcuts" /></button></li>
              {MORE.map((m) => <li key={m.href}><Link href={m.href} className={cn(menuRow, "rounded-none! [li:last-child>&]:rounded-b-xl!")}><MenuRowBody icon={m.icon} label={m.label} /></Link></li>)}
            </ul>
          </div>
          </>}
        </div>

        <div data-settings-content className={cn("min-w-0 max-w-2xl lg:-mt-14", view === "menu" && "max-lg:hidden")}>
          <AnimatePresence mode="wait">
            <motion.div key={tab} initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -12 }} transition={{ duration: 0.18, ease: [0.23, 1, 0.32, 1] }} className="space-y-4">
              {tab === "account" && (<>
                <Group title="Your details" onSubmit={(e) => { e.preventDefault(); actions.updateUser(profile); setDraft({}); saved("Profile saved."); }}>
                  <div className="grid gap-4 px-4 py-4 sm:grid-cols-2">
                    <Field label="Name" htmlFor="p-name"><input id="p-name" maxLength={200} className={fieldClass} value={profile.name} onChange={(e) => setProfile({ ...profile, name: e.target.value })} /></Field>
                    <Field label="Company" htmlFor="p-company"><input id="p-company" maxLength={200} className={fieldClass} value={profile.company} onChange={(e) => setProfile({ ...profile, company: e.target.value })} /></Field>
                    <div className="sm:col-span-2"><Field label="Email" htmlFor="p-email"><input id="p-email" maxLength={320} type="email" className={fieldClass} value={profile.email} onChange={(e) => setProfile({ ...profile, email: e.target.value })} /></Field></div>
                  </div>
                  <div className="flex justify-end px-4 py-3"><Button type="submit">Save profile</Button></div>
                </Group>

                <Group title="Currency">
                  <Row label="Preferred currency" hint="Used for Home and Disputes totals. Other currencies are listed separately, not converted." htmlFor="currency">
                    <SelectMenu id="currency" label="Preferred currency" className="w-64 max-w-full" searchable value={st.currency} options={CURRENCY_OPTIONS} onChange={(v) => { actions.updateSettings({ currency: v as Currency }); saved(`Currency set to ${v}.`); }} />
                  </Row>
                </Group>
              </>)}

              {tab === "account" && <WorkspaceGroup />}

              {tab === "account" && (
                <Group title="Display">
                  <div className="p-4"><Segmented name="density" label="Table density" value={density} options={DENSITY_OPTIONS} onChange={(d) => { setDensity(d); saved(`Spacing set to ${d}.`); }} /></div>
                  <div className="px-4"><Toggle id="details-open" label="Show full detail on bills" checked={st.details === "open"} onChange={(on) => { actions.updateSettings({ details: on ? "open" : "folded" }); saved(on ? "Bills open with full detail." : "Details start folded."); }} /></div>
                </Group>
              )}

              {tab === "account" && (
                <Group title="Tools">
                  <div className="px-4"><Toggle id="business-tools" label="Business tools" description="Bank statement check, month-end close, books and extra bill tools." checked={business} onChange={setBusinessTools} /></div>
                  <ForensicToggle review />
                </Group>
              )}

              {tab === "account" && (
                <Group title="Feel">
                  <div className="px-4"><Toggle id="sounds" label="Sounds" checked={sound} onChange={setSound} /></div>
                  <div className="px-4"><Toggle id="tactile" label="Tactile click" description="Tick on tap, for screens without vibration. Off when motion is reduced." checked={tactile} onChange={setTactile} /></div>
                  <div className="px-4"><Toggle id="calm" label="Reduce motion" description="Skips the line sweep, card slides and counting numbers." checked={calm} onChange={setCalm} /></div>
                </Group>
              )}

              {tab === "monitoring" && (<>
                <QuantControls />

                <Group title="Your checks" description="A check that is off flags nothing.">
                  {RULE_META.map((r) => (
                    <div key={r.id} className="px-4"><Toggle id={`rule-${r.id}`} label={r.name} description={[r.description, overrideNote(stats[r.id])].filter(Boolean).join(" ")} checked={!st.disabledRules.includes(r.id)} onChange={(on) => toggleRule(r.id, on)} /></div>
                  ))}
                </Group>

                {st.exceptions.length > 0 && (
                  <Group title="Your rules: remembered as expected" description="Price changes and fees you marked as expected.">
                    {st.exceptions.map((e) => (
                      <Row key={e.id} label={`${s.vendors.find((v) => v.id === e.vendorId)?.name ?? "Vendor"}: ${e.ruleId === "price_history" ? "price changes" : "extra fees"}`} hint={[e.reason, e.expiresOn ? `until ${e.expiresOn}` : ""].filter(Boolean).join(", ") || undefined}>
                        <Button size="sm" onClick={() => actions.removeVendorException(e.id)}>Flag again</Button>
                      </Row>
                    ))}
                  </Group>
                )}

                <LocalAiGroup />
              </>)}

              {tab === "reminders" && (
                <Group title="Remind me about" description="Shown in the notification bell only. No email or push.">
                  <div className="px-4"><Toggle id="r-review" icon={AlarmClock} label="Overdue reviews" checked={st.reminders.overdueReview} onChange={(v) => setReminder({ overdueReview: v })} /></div>
                  <div className="px-4"><Toggle id="r-due" icon={CalendarClock} label="Upcoming due dates" checked={st.reminders.upcomingDue} onChange={(v) => setReminder({ upcomingDue: v })} /></div>
                  <div className="px-4"><Toggle id="r-reply" icon={MessageCircle} label="Vendor replies" checked={st.reminders.vendorReply} onChange={(v) => setReminder({ vendorReply: v })} /></div>
                </Group>
              )}

              {tab === "plan" && <PlanGroup />}

              {tab === "privacy" && (<>
                <div>
                  <DataFacts invoices={s.invoices.length} sample={s.invoices.filter((i) => i.source !== "upload").length} />
                  <p className="mt-2 flex items-center gap-1 text-sm text-muted-foreground">What leaves this device<InfoTip label="how your data is handled">Files you add here are never uploaded; only the extracted fields are kept. Bills you email in or fetch from Gmail wait on our server first. Overbill never contacts vendors or banks, and has no advertising or tracking.</InfoTip></p>
                </div>

                <Group title="Lock">
                  <LockSettings />
                  <ServerSecurity />
                </Group>

                <Group title="Backups">
                  <Row label="Export a copy"><Button onClick={exportData}><Download className="size-4" aria-hidden />Export JSON</Button></Row>
                  <EncryptedBackup state={s} />
                  <div id="backup"><BackupExtras /></div>
                  <div className="px-4"><MutedChecks /></div>
                </Group>

                <RestoreSnapshots />
                <Disclosure title="Restore from a backup or export a CSV"><DataView embedded /></Disclosure>

                <Group title="Sample data">
                  <Row label="Fictional example bills" hint={hasSample ? "Takes the examples out. Your own records stay." : "Loads a made-up set so you can try things out."}>
                    <Button onClick={() => { if (hasSample) actions.removeSample(); else if (hasOwnData(s)) setConfirm("sample"); else loadSample(); }}><FlaskConical className="size-4" aria-hidden />{hasSample ? "Remove sample data" : "Load sample data"}</Button>
                  </Row>
                </Group>

                <Group title="Beta feedback">
                  <Row label="Send feedback" hint="Email includes app version and browser details only."><FeedbackLink className="inline-flex min-h-10 items-center rounded-full border px-4 text-sm font-semibold hover:bg-muted">Write an email</FeedbackLink></Row>
                </Group>

                <Group title="Screen sharing">
                  <div className="px-4"><Toggle id="redact-mode" label="Privacy mode" description="Blurs names, numbers and addresses. It can miss some." checked={redact} onChange={setRedact} /></div>
                  <HiddenWords />
                </Group>

                <SovereigntyCard />


                <Disclosure title="Export a filtered list"><FilteredExport /></Disclosure>

                {emailIntake && <Group title="Bills by email">
                  <BillsByEmail />
                </Group>}

                <Disclosure title="Diagnostics">
                  <Row label="Storage and error report"><DiagnosticsPanel /></Row>
                </Disclosure>

                <Disclosure title="Danger zone">
                  <div className="divide-y divide-border">
                    <Row label="Delete everything" hint="Permanently removes all records and your profile." danger><Button variant="danger" onClick={() => setConfirm("clear")}><Trash2 className="size-4" aria-hidden />Delete all data</Button></Row>
                  </div>
                </Disclosure>
              </>)}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>

      <Modal open={confirm === "sample"} onClose={() => setConfirm(null)} title="Replace your data with sample data?">
        <p className="text-sm text-muted-foreground">Your bills, vendors and cases are replaced. Profile and settings stay. Export first.</p>
        <div className="mt-5 flex justify-end gap-2"><Button onClick={() => setConfirm(null)}>Cancel</Button><Button variant="primary" onClick={loadSample}>Load sample data</Button></div>
      </Modal>
      {confirm === "clear" && <EraseDialog action="Delete everything" onClose={() => setConfirm(null)} onBackup={exportData} hasOwnData={hasOwnData(s)} onDone={(ok) => saved(ok ? "All data deleted." : "Data erased, but a copy from before an update could not be removed. Clear this site’s data in your browser settings.")} />}
    </>
  );
}
