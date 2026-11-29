"use client";
import { downloadBlob } from "@/lib/download";
import { markBackedUp, useBackupAge } from "@/lib/backup";
import { AnimatePresence, motion } from "framer-motion";
import { useState, useSyncExternalStore } from "react";
import { Bell, Check, KeyRound, Download, RotateCcw, ShieldCheck, SlidersHorizontal, Trash2, UserRound } from "lucide-react";
import { RULE_META } from "@/lib/audit/engine";
import { actions, useAppState } from "@/lib/data/store";
import type { Currency, RuleId, Sensitivity } from "@/lib/types";
import { CURRENCIES, currencyName } from "@/lib/currencies";
import { SelectMenu } from "@/components/ui/select-menu";
import { EncryptedBackup } from "@/components/encrypted-backup";
import { LockSettings } from "@/components/lock-settings";
import { ServerSecurity } from "@/components/server-security";
import { useUrlParam } from "@/lib/url-state";
import { DataView } from "@/components/data-view";
import { LocalAiHelp } from "@/components/local-ai-help";
import { Avatar } from "@/components/avatar";
import { localAiStatus, setLocalAi, useLocalAi } from "@/lib/extraction/local-ai";
import { forgetLocalFlags } from "@/lib/get-started";
import { ProfilePictureDialog } from "@/components/profile-picture-dialog";
import { Button, Disclosure, Field, fieldClass, Modal, PageHeader, Toggle } from "@/components/ui";
import { Group, Row, Segmented, SettingsNav } from "@/components/settings-parts";
import { PlanGroup } from "@/components/plan-group";
import { subscribeLock, vaultEnabled } from "@/lib/data/vault-session";

const CURRENCY_OPTIONS = CURRENCIES.map((c) => ({ value: c, label: `${currencyName(c)} (${c})` }));

// The URL values stay as they were (?tab=monitoring still works); only the labels changed.
const TABS = [
  { value: "account", label: "Profile", icon: UserRound },
  { value: "monitoring", label: "Checks", icon: SlidersHorizontal },
  { value: "reminders", label: "Reminders", icon: Bell },
  { value: "privacy", label: "Privacy & data", icon: ShieldCheck },
  { value: "plan", label: "Plan", icon: KeyRound },
] as const;
type Tab = (typeof TABS)[number]["value"];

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
    <Group title="AI helper for messy bills" description="Optional, and off by default. Most people never need it. Nothing leaves your computer, and medical documents are never given to it.">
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
function DataFacts({ invoices }: { invoices: number }) {
  const locked = useSyncExternalStore(subscribeLock, vaultEnabled, () => false);
  const backup = useBackupAge();
  const backupText = backup === undefined ? "Checking…" : backup === null ? "Never" : backup === 0 ? "Today" : `${backup} day${backup === 1 ? "" : "s"} ago`;
  return (
    <dl className="grid gap-5 border-b border-border pb-6 sm:grid-cols-3" data-testid="data-facts">
      <div><dt className="text-sm text-muted-foreground">Kept in this browser</dt><dd className="mt-0.5 text-sm font-medium">{invoices} invoice{invoices === 1 ? "" : "s"}</dd></div>
      <div><dt className="text-sm text-muted-foreground">Lock</dt><dd className="mt-0.5 text-sm font-medium">{locked ? "On, data is encrypted" : "Off, data is not encrypted"}</dd></div>
      <div><dt className="text-sm text-muted-foreground">Last backup</dt><dd className="mt-0.5 text-sm font-medium">{backupText}</dd></div>
    </dl>
  );
}

export function SettingsView() {
  const s = useAppState();
  // Edits are kept as a draft over the stored profile, so the form shows persisted values once the store hydrates.
  const [draft, setDraft] = useState<Partial<typeof s.user>>({});
  const profile = { name: draft.name ?? s.user.name, company: draft.company ?? s.user.company, email: draft.email ?? s.user.email };
  const setProfile = (p: typeof profile) => setDraft(p);
  const [msg, setMsg] = useState("");
  const [tab, setTab] = useUrlParam<Tab>("tab", TABS.map((t) => t.value), "account"); // the open section survives a refresh and can be linked
  const [picDialog, setPicDialog] = useState(false);
  const [confirm, setConfirm] = useState<null | "reset" | "clear">(null);
  const st = s.settings;
  const toggleRule = (id: RuleId, on: boolean) => actions.updateSettings({ disabledRules: on ? st.disabledRules.filter((r) => r !== id) : [...st.disabledRules, id] });
  const saved = (text: string) => setMsg(text);

  function exportData() {
    const blob = new Blob([JSON.stringify({ ...s, exportedAt: new Date().toISOString() }, null, 2)], { type: "application/json" });
    downloadBlob(blob, "overbill-export.json"); markBackedUp();
    saved("Exported your data as JSON.");
  }

  return (
    <>
      <PageHeader title="Settings" description="Changes save as you make them. Only the profile has its own Save button." />
      <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex justify-center px-4">
        <AnimatePresence mode="wait" initial={false}>
          {msg && (
            <motion.p key={msg} initial={{ opacity: 0, y: 12, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 8 }} transition={{ type: "spring", stiffness: 420, damping: 32 }}
              className="inline-flex items-center gap-2 rounded-full border border-ok-line bg-card px-4 py-2 text-sm font-medium text-ok">
              <Check className="size-4" aria-hidden />{msg}
            </motion.p>
          )}
        </AnimatePresence>
      </div>

      <div className="grid gap-6 lg:grid-cols-[12rem_minmax(0,1fr)] lg:gap-12">
        <SettingsNav items={TABS} value={tab} onChange={setTab} />

        <div className="min-w-0 max-w-2xl">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div key={tab} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.12 }} className="space-y-10">
              {tab === "account" && (<>
                <Group title="Profile" onSubmit={(e) => { e.preventDefault(); actions.updateUser(profile); setDraft({}); saved("Profile saved."); }}>
                  <div className="flex items-center gap-4 px-4 py-4">
                    <Avatar name={profile.name} email={profile.email} picture={s.user.picture} size={56} />
                    <Button type="button" onClick={() => setPicDialog(true)}>Change picture</Button>
                  </div>
                  <div className="grid gap-4 px-4 py-4 sm:grid-cols-2">
                    <Field label="Name" htmlFor="p-name"><input id="p-name" className={fieldClass} value={profile.name} onChange={(e) => setProfile({ ...profile, name: e.target.value })} /></Field>
                    <Field label="Company" htmlFor="p-company"><input id="p-company" className={fieldClass} value={profile.company} onChange={(e) => setProfile({ ...profile, company: e.target.value })} /></Field>
                    <div className="sm:col-span-2"><Field label="Email" htmlFor="p-email"><input id="p-email" type="email" className={fieldClass} value={profile.email} onChange={(e) => setProfile({ ...profile, email: e.target.value })} /></Field></div>
                  </div>
                  <div className="flex justify-end px-4 py-3"><Button type="submit" variant="primary">Save profile</Button></div>
                </Group>

                <Group title="Currency">
                  <Row label="Preferred currency" hint="Used for totals and the dashboard. Overbill never converts one currency into another." htmlFor="currency">
                    <SelectMenu id="currency" label="Preferred currency" className="w-64 max-w-full" searchable value={st.currency} options={CURRENCY_OPTIONS} onChange={(v) => { actions.updateSettings({ currency: v as Currency }); saved(`Currency set to ${v}.`); }} />
                  </Row>
                </Group>
              </>)}

              {tab === "monitoring" && (<>
                <Group title="Sensitivity" description="How big a price change has to be before Overbill flags it. Balanced suits most people.">
                  <div className="p-4">
                    <Segmented name="sens" label="Monitoring sensitivity" value={st.sensitivity === "custom" ? "balanced" : st.sensitivity} options={SENS}
                      onChange={(id) => { actions.updateSettings({ sensitivity: id }); saved(`Sensitivity set to ${SENS.find((o) => o.id === id)?.label.toLowerCase()}.`); }} />
                  </div>
                </Group>

                <Group title="Individual checks" description="Turning a check off means it never flags anything.">
                  {RULE_META.map((r) => (
                    <div key={r.id} className="px-4"><Toggle id={`rule-${r.id}`} label={r.name} description={r.description} checked={!st.disabledRules.includes(r.id)} onChange={(on) => toggleRule(r.id, on)} /></div>
                  ))}
                </Group>

                {st.exceptions.length > 0 && (
                  <Group title="Remembered as expected" description="Price changes and fees you told Overbill to expect. Flag again to bring the warning back.">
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
                <Group title="Reminders" description="These show in the notification bell. Nothing is emailed or pushed to your phone.">
                  <div className="px-4"><Toggle id="r-review" label="Overdue reviews" description="An invoice with open findings that nobody has looked at." checked={st.reminders.overdueReview} onChange={(v) => actions.updateSettings({ reminders: { ...st.reminders, overdueReview: v } })} /></div>
                  <div className="px-4"><Toggle id="r-due" label="Upcoming due dates" description="An unpaid invoice with open findings that is almost due." checked={st.reminders.upcomingDue} onChange={(v) => actions.updateSettings({ reminders: { ...st.reminders, upcomingDue: v } })} /></div>
                  <div className="px-4"><Toggle id="r-reply" label="Vendor replies" description="A dispute that has had no update for a while." checked={st.reminders.vendorReply} onChange={(v) => actions.updateSettings({ reminders: { ...st.reminders, vendorReply: v } })} /></div>
                </Group>
              )}

              {tab === "plan" && <PlanGroup />}

              {tab === "privacy" && (<>
                <div>
                  <DataFacts invoices={s.invoices.filter((i) => i.source === "upload").length} />
                  <ul className="mt-6 list-disc space-y-1.5 pl-5 text-sm text-muted-foreground">
                    <li>Files are never uploaded. Only the extracted fields are kept.</li>
                    <li>Those fields are stored <strong className="font-medium text-foreground">unencrypted</strong> in this browser unless you turn the lock on.</li>
                    <li>Overbill never contacts vendors or banks.</li>
                    <li>There is no analytics or tracking, so there is nothing to switch off.</li>
                  </ul>
                </div>

                <Group title="Back up and lock">
                  <Row label="Export a copy" hint="Download everything as a JSON file."><Button onClick={exportData}><Download className="size-4" aria-hidden />Export JSON</Button></Row>
                  <EncryptedBackup state={s} />
                  <LockSettings />
                  <ServerSecurity />
                </Group>

                <Disclosure title="Restore from a backup or export a CSV" subtitle="Import a backup file, export findings, erase everything"><DataView /></Disclosure>

                <Group title="Start over">
                  <Row label="Reset to the demo set" hint="Restores the fictional invoices. Your preferences stay."><Button onClick={() => setConfirm("reset")}><RotateCcw className="size-4" aria-hidden />Reset demo data</Button></Row>
                  <Row label="Delete everything" hint="Permanently removes all records and your profile." danger><Button variant="danger" onClick={() => setConfirm("clear")}><Trash2 className="size-4" aria-hidden />Delete all data</Button></Row>
                </Group>
              </>)}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>

      <ProfilePictureDialog open={picDialog} onClose={() => setPicDialog(false)} name={profile.name} />
      <Modal open={confirm === "reset"} onClose={() => setConfirm(null)} title="Reset demo data?">
        <p className="text-sm text-muted-foreground">This restores the original demo data. Your profile and preferences are kept.</p>
        <div className="mt-5 flex justify-end gap-2"><Button onClick={() => setConfirm(null)}>Cancel</Button><Button variant="primary" onClick={() => { actions.resetDemo(); setConfirm(null); saved("Demo data restored."); }}>Reset demo data</Button></div>
      </Modal>
      <Modal open={confirm === "clear"} onClose={() => setConfirm(null)} title="Delete all data?">
        <p className="text-sm text-muted-foreground">This permanently removes all invoices, vendors and recovery cases, and blanks your profile. Export first if you want a copy.</p>
        <div className="mt-5 flex justify-end gap-2"><Button onClick={() => setConfirm(null)}>Cancel</Button><Button variant="danger" onClick={() => { actions.clearAll(); forgetLocalFlags(); setConfirm(null); saved("All data deleted."); }}>Delete everything</Button></div>
      </Modal>
    </>
  );
}
