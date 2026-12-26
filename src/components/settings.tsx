"use client";
import { HiddenWords } from "@/components/hidden-words";
import { BackupExtras } from "@/components/insights/backup-extras";
import { MutedChecks } from "@/components/insights/muted-checks";
import Link from "next/link";
import { downloadBlob } from "@/lib/download";
import { markBackedUp, useBackupAge } from "@/lib/backup";
import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AlarmClock, ArrowLeft, Bell, BookOpen, CalendarClock, Download, FileText, FlaskConical, Keyboard, KeyRound, LifeBuoy, MessageCircle, ScrollText, ShieldCheck, SlidersHorizontal, Trash2, UserRound } from "lucide-react";
import { RULE_META } from "@/lib/audit/engine";
import { openShortcuts } from "@/components/shortcuts";
import { actions, hasOwnData, useAppState } from "@/lib/data/store";
import type { Currency, RuleId, Sensitivity } from "@/lib/types";
import { CURRENCIES, currencyName } from "@/lib/currencies";
import { SelectMenu } from "@/components/ui/select-menu";
import { EncryptedBackup } from "@/components/encrypted-backup";
import { LockSettings } from "@/components/lock-settings";
import { ServerSecurity } from "@/components/server-security";
import { useUrlParam } from "@/lib/url-state";
import { notify } from "@/lib/toast";
import { setDensity, setRedact, useDensity, useRedact } from "@/lib/prefs";
import { DENSITY_OPTIONS } from "@/components/density-toggle";
import { FilteredExport, RestoreSnapshots } from "@/components/data-safety";
import { DataView } from "@/components/data-view";
import { SovereigntyCard } from "@/components/guard/sovereignty-card";
import { LocalAiHelp } from "@/components/local-ai-help";
import { Avatar } from "@/components/avatar";
import { localAiStatus, setLocalAi, useLocalAi } from "@/lib/extraction/local-ai";
import { setSound, useSound } from "@/lib/sound";
import { setTactile, useTactile } from "@/lib/haptics";
import { setCalm, useCalm } from "@/lib/prefs";
import { forgetLocalFlags } from "@/lib/get-started";
import { ProfilePictureDialog } from "@/components/profile-picture-dialog";
import { Button, Disclosure, Field, fieldClass, Modal, Toggle } from "@/components/ui";
import { DarkModeRow } from "@/components/theme-toggle";
import { cn } from "@/lib/cn";
import { InfoTip } from "@/components/ui/info-tip";
import { Group, menuRow, MenuRowBody, Row, Segmented, SettingsNav } from "@/components/settings-parts";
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
  { href: "/how-it-works", label: "How it works", icon: BookOpen },
  { href: "/privacy", label: "Privacy policy", icon: ScrollText },
  { href: "/terms", label: "Terms", icon: FileText },
];

const SENS: { id: Sensitivity; label: string; desc: string }[] = [
  { id: "relaxed", label: "Relaxed", desc: "Only larger changes are flagged (thresholds ×1.5)." },
  { id: "balanced", label: "Balanced", desc: "A change of 5% is noted, 10% is worth investigating, 20% is high priority." },
  { id: "strict", label: "Strict", desc: "Smaller changes are flagged (thresholds ×0.6)." },
];

function LocalAiGroup() {
  const on = useLocalAi();
  const [status, setStatus] = useState("");
  const change = async (v: boolean) => { setLocalAi(v); setStatus(v ? "Checking…" : ""); if (v) setStatus((await localAiStatus()).message); };
  return (
    <div>
    <Group title="AI helper for messy bills" description="Optional, and off by default. Most people never need it. Medical documents are never given to it.">
      <div className="px-4">
        <Toggle id="local-ai" checked={on} onChange={change} label="Let a helper on this computer try bills Overbill can't read" />
      </div>
      {on && <p role="status" className="px-4 py-3 text-sm text-muted-foreground">{status || "On. It only works if the helper is installed (see the steps below). If it isn't, Overbill carries on without it."}</p>}
    </Group>
    <div className="mt-3"><LocalAiHelp /></div>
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
  // Edits are kept as a draft over the stored profile, so the form shows persisted values once the store hydrates.
  const [draft, setDraft] = useState<Partial<typeof s.user>>({});
  const profile = { name: draft.name ?? s.user.name, company: draft.company ?? s.user.company, email: draft.email ?? s.user.email };
  const setProfile = (p: typeof profile) => setDraft(p);
  const [view, setView] = useUrlParam<Tab | "menu">("tab", VIEWS, "menu"); // the open section survives a refresh and can be linked
  const tab: Tab = view === "menu" ? "account" : view;
  const current = TABS.find((t) => t.value === tab)!;
  const pushed = useRef(false);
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
  const [picDialog, setPicDialog] = useState(false);
  const [confirm, setConfirm] = useState<null | "sample" | "clear">(null);
  const [typed, setTyped] = useState("");
  const st = s.settings;
  const hasSample = s.invoices.some((i) => i.source === "demo");
  const loadSample = () => { actions.resetDemo(); setConfirm(null); saved("Sample data loaded."); };
  const saved = (message: string) => notify({ message });
  const density = useDensity();
  const redact = useRedact();
  const sound = useSound();
  const tactile = useTactile();
  const calm = useCalm();
  const toggleRule = (id: RuleId, on: boolean) => { actions.updateSettings({ disabledRules: on ? st.disabledRules.filter((r) => r !== id) : [...st.disabledRules, id] }); saved(`Saved: ${RULE_META.find((r) => r.id === id)?.name} ${on ? "on" : "off"}.`); };
  const setReminder = (patch: Partial<typeof st.reminders>) => { actions.updateSettings({ reminders: { ...st.reminders, ...patch } }); saved("Saved."); };

  function exportData() {
    const blob = new Blob([JSON.stringify({ ...s, exportedAt: new Date().toISOString() }, null, 2)], { type: "application/json" });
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
          <motion.button type="button" onClick={() => openSection("account")} initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} whileHover={{ scale: 1.02 }} whileTap={{ scale: 0.97 }} transition={{ type: "spring", stiffness: 380, damping: 26 }} className="flex cursor-pointer flex-col items-center rounded-xl py-3 text-center outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <Avatar name={s.user.name} email={s.user.email} picture={s.user.picture} size={88} />
            <span className="mt-3 max-w-full truncate font-heading text-xl font-semibold">{s.user.name || "Your profile"}</span>
            <span className="max-w-full truncate text-sm text-muted-foreground">{s.user.email || "Add your name and email"}</span>
          </motion.button>
          <SettingsNav items={TABS} value={tab} onChange={openSection} />
          <div>
            <p className="mb-2 px-1 text-sm text-muted-foreground">More</p>
            <ul className="divide-y divide-border rounded-xl bg-card">
              <li><DarkModeRow /></li>
              <li className="max-lg:hidden"><button type="button" onClick={openShortcuts} className={cn(menuRow, "w-full cursor-pointer rounded-none!")}><MenuRowBody icon={Keyboard} label="Keyboard shortcuts" /></button></li>
              {MORE.map((m) => <li key={m.href}><Link href={m.href} className={cn(menuRow, "rounded-none! [li:last-child>&]:rounded-b-xl!")}><MenuRowBody icon={m.icon} label={m.label} /></Link></li>)}
            </ul>
          </div>
        </div>

        <div className={cn("min-w-0 max-w-2xl lg:-mt-14", view === "menu" && "max-lg:hidden")}>
          <AnimatePresence mode="wait">
            <motion.div key={tab} initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -12 }} transition={{ duration: 0.18, ease: [0.23, 1, 0.32, 1] }} className="space-y-10">
              {tab === "account" && (<>
                <Group title="Your details" onSubmit={(e) => { e.preventDefault(); actions.updateUser(profile); setDraft({}); saved("Profile saved."); }}>
                  <div className="flex items-center gap-4 px-4 py-4">
                    <Avatar name={profile.name} email={profile.email} picture={s.user.picture} size={56} />
                    <Button type="button" onClick={() => setPicDialog(true)}>Change picture</Button>
                  </div>
                  <div className="grid gap-4 px-4 py-4 sm:grid-cols-2">
                    <Field label="Name" htmlFor="p-name"><input id="p-name" maxLength={200} className={fieldClass} value={profile.name} onChange={(e) => setProfile({ ...profile, name: e.target.value })} /></Field>
                    <Field label="Company" htmlFor="p-company"><input id="p-company" maxLength={200} className={fieldClass} value={profile.company} onChange={(e) => setProfile({ ...profile, company: e.target.value })} /></Field>
                    <div className="sm:col-span-2"><Field label="Email" htmlFor="p-email"><input id="p-email" maxLength={320} type="email" className={fieldClass} value={profile.email} onChange={(e) => setProfile({ ...profile, email: e.target.value })} /></Field></div>
                  </div>
                  <div className="flex justify-end px-4 py-3"><Button type="submit">Save profile</Button></div>
                </Group>

                <Group title="Currency">
                  <Row label="Preferred currency" hint="Shown first, and used for the Home and Disputes totals. Other currencies are listed separately, never converted or added in." htmlFor="currency">
                    <SelectMenu id="currency" label="Preferred currency" className="w-64 max-w-full" searchable value={st.currency} options={CURRENCY_OPTIONS} onChange={(v) => { actions.updateSettings({ currency: v as Currency }); saved(`Currency set to ${v}.`); }} />
                  </Row>
                </Group>
              </>)}

              {tab === "account" && <WorkspaceGroup />}

              {tab === "account" && (
                <Group title="Display" description="How much room rows and cards take.">
                  <div className="p-4"><Segmented name="density" label="Table density" value={density} options={DENSITY_OPTIONS} onChange={(d) => { setDensity(d); saved(`Spacing set to ${d}.`); }} /></div>
                </Group>
              )}

              {tab === "account" && (
                <Group title="Feel">
                  <div className="px-4"><Toggle id="sounds" label="Sounds" description="Quiet cues when you triage, record money back or clear a bill. Off by default." checked={sound} onChange={setSound} /></div>
                  <div className="px-4"><Toggle id="tactile" label="Tactile click" description="A soft mechanical tick with taps, for screens that cannot vibrate. Off by default; Reduce motion silences it." checked={tactile} onChange={setTactile} /></div>
                  <div className="px-4"><Toggle id="calm" label="Reduce motion" description="Skips the line sweep, card slides and counting numbers." checked={calm} onChange={setCalm} /></div>
                </Group>
              )}

              {tab === "monitoring" && (<>
                <Group title="Sensitivity" description="How big a price change has to be before Overbill flags it. Balanced suits most people.">
                  <div className="p-4">
                    <Segmented name="sens" label="Monitoring sensitivity" value={st.sensitivity === "custom" ? "balanced" : st.sensitivity} options={SENS}
                      onChange={(id) => { actions.updateSettings({ sensitivity: id }); saved(`Sensitivity set to ${SENS.find((o) => o.id === id)?.label.toLowerCase()}.`); }} />
                  </div>
                </Group>

                <Group title="Your checks" description="Set up the way you want them. Turning a check off means it never flags anything.">
                  {RULE_META.map((r) => (
                    <div key={r.id} className="px-4"><Toggle id={`rule-${r.id}`} label={r.name} description={r.description} checked={!st.disabledRules.includes(r.id)} onChange={(on) => toggleRule(r.id, on)} /></div>
                  ))}
                </Group>

                {st.exceptions.length > 0 && (
                  <Group title="Your rules: remembered as expected" description="Price changes and fees you told Overbill to expect. These are rules you set, kept on this device. Flag again to bring the warning back.">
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
                <Group title="Remind me about" description="These show in the notification bell. Nothing is emailed or pushed to your phone.">
                  <div className="px-4"><Toggle id="r-review" icon={AlarmClock} label="Overdue reviews" description="An invoice with open findings that nobody has looked at." checked={st.reminders.overdueReview} onChange={(v) => setReminder({ overdueReview: v })} /></div>
                  <div className="px-4"><Toggle id="r-due" icon={CalendarClock} label="Upcoming due dates" description="An unpaid invoice with open findings that is almost due." checked={st.reminders.upcomingDue} onChange={(v) => setReminder({ upcomingDue: v })} /></div>
                  <div className="px-4"><Toggle id="r-reply" icon={MessageCircle} label="Vendor replies" description="A dispute that has had no update for a while." checked={st.reminders.vendorReply} onChange={(v) => setReminder({ vendorReply: v })} /></div>
                </Group>
              )}

              {tab === "plan" && <PlanGroup />}

              {tab === "privacy" && (<>
                <div>
                  <DataFacts invoices={s.invoices.length} sample={s.invoices.filter((i) => i.source !== "upload").length} />
                  <p className="mt-2 flex items-center gap-1 text-sm text-muted-foreground">Stored unencrypted unless you turn the lock on.<InfoTip label="how your data is handled">Files are never uploaded; only the extracted fields are kept. Overbill never contacts vendors or banks, and has no analytics or tracking.</InfoTip></p>
                </div>

                <Group title="Backups">
                  <Row label="Export a copy" hint="Download everything as a JSON file."><Button onClick={exportData}><Download className="size-4" aria-hidden />Export JSON</Button></Row>
                  <EncryptedBackup state={s} />
                  <div id="backup"><BackupExtras /></div>
                  <div className="px-4"><MutedChecks /></div>
                </Group>

                <Group title="Sample data">
                  <Row label="Fictional example bills" hint={hasSample ? "Takes the examples out. Your own records stay." : "Loads a made-up set so you can try things out."}>
                    <Button onClick={() => { if (hasSample) actions.removeSample(); else if (hasOwnData(s)) setConfirm("sample"); else loadSample(); }}><FlaskConical className="size-4" aria-hidden />{hasSample ? "Remove sample data" : "Load sample data"}</Button>
                  </Row>
                </Group>

                <Group title="Screen sharing">
                  <div className="px-4"><Toggle id="redact-mode" label="Privacy mode" description="Blurs names, account and invoice numbers, emails and addresses it recognises. Check your screen before sharing: it can miss some." checked={redact} onChange={setRedact} /></div>
                  <HiddenWords />
                </Group>

                <SovereigntyCard onErase={() => setConfirm("clear")} />

                <RestoreSnapshots />

                <Disclosure title="Export a filtered list"><FilteredExport /></Disclosure>

                <Group title="Lock">
                  <LockSettings />
                  <ServerSecurity />
                </Group>

                <Disclosure title="Restore from a backup or export a CSV"><DataView embedded /></Disclosure>

                <Disclosure title="Diagnostics">
                  <Row label="Storage and error report" hint="For working out why something misbehaves on this device."><DiagnosticsPanel /></Row>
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

      <ProfilePictureDialog open={picDialog} onClose={() => setPicDialog(false)} name={profile.name} />
      <Modal open={confirm === "sample"} onClose={() => setConfirm(null)} title="Replace your data with sample data?">
        <p className="text-sm text-muted-foreground">This swaps your invoices, credit notes, vendors, agreed rates, review decisions and recovery cases for the fictional sample set. Your profile and settings stay. Export a copy first if you want to keep what you have.</p>
        <div className="mt-5 flex justify-end gap-2"><Button onClick={() => setConfirm(null)}>Cancel</Button><Button variant="primary" onClick={loadSample}>Load sample data</Button></div>
      </Modal>
      <Modal open={confirm === "clear"} onClose={() => { setConfirm(null); setTyped(""); }} title="Delete all data?">
        <p className="text-sm text-muted-foreground">This permanently removes all invoices, vendors and recovery cases, and blanks your profile. Export first if you want a copy.</p>
        <label htmlFor="delete-word" className="mt-4 block text-sm font-medium">Type DELETE to confirm<input id="delete-word" autoComplete="off" className={`${fieldClass} mt-1.5`} value={typed} onChange={(e) => setTyped(e.target.value)} /></label>
        <div className="mt-5 flex justify-end gap-2"><Button onClick={() => { setConfirm(null); setTyped(""); }}>Cancel</Button><Button variant="danger" disabled={typed.trim() !== "DELETE"} onClick={() => { void actions.clearAll().then((ok) => saved(ok ? "All data deleted." : "Data erased, but a copy from before an update could not be removed. Clear this site’s data in your browser settings.")); forgetLocalFlags(); setTyped(""); setConfirm(null); }}>Delete everything</Button></div>
      </Modal>
    </>
  );
}
