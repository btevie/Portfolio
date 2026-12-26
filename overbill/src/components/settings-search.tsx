"use client";

import { Search } from "lucide-react";
import Link from "next/link";
import { fieldClass } from "@/components/ui";
import { menuRow } from "@/components/settings-parts";
import { DarkModeRow } from "@/components/theme-toggle";
import { RULE_META } from "@/lib/audit/engine";
import { cn } from "@/lib/cn";

export type SettingsTab = "account" | "plan" | "monitoring" | "reminders" | "privacy";
/** `find` is the heading or label on the page to scroll to; `words` are other things people might type for it. */
type Entry = { tab: SettingsTab; find: string; label?: string; words?: string };

const TAB_NAMES: Record<SettingsTab, string> = { account: "Profile", plan: "Plan", monitoring: "Checks", reminders: "Reminders", privacy: "Privacy & data" };

const ENTRIES: Entry[] = [
  { tab: "account", find: "Your details", words: "name company email profile" },
  { tab: "account", find: "Preferred currency", words: "money euro dollar" },
  { tab: "account", find: "Show full detail on bills", words: "more details folded open expand" },
  { tab: "account", find: "Your workspace", words: "accent colour color owl mood picture sign-off opening closing line wording" },
  { tab: "account", find: "Display", label: "Table density", words: "spacing compact rows" },
  { tab: "account", find: "Sounds", words: "audio feel" },
  { tab: "account", find: "Tactile click", words: "haptic vibrate feel" },
  { tab: "account", find: "Reduce motion", words: "animation accessibility" },
  { tab: "plan", find: "Plan", words: "licence license key subscription upgrade price" },
  { tab: "monitoring", find: "Sensitivity", words: "strict balanced relaxed preset" },
  { tab: "monitoring", find: "Tolerances", words: "rounding slack difference" },
  { tab: "monitoring", find: "Materiality", words: "small amounts minimum floor ignore" },
  { tab: "monitoring", find: "Checks you can switch", words: "duplicate cadence payment term round number benford" },
  { tab: "monitoring", find: "Advanced quant parameters", words: "statistics baseline outlier detectors window" },
  ...RULE_META.map((r): Entry => ({ tab: "monitoring", find: r.name, words: `check rule ${r.description}` })),
  { tab: "monitoring", find: "AI helper for messy bills", words: "local ai model" },
  { tab: "reminders", find: "Overdue reviews", words: "notification remind" },
  { tab: "reminders", find: "Upcoming due dates", words: "notification remind deadline" },
  { tab: "reminders", find: "Vendor replies", words: "notification remind dispute" },
  { tab: "privacy", find: "Export a copy", words: "backup download json" },
  { tab: "privacy", find: "Encrypted backup", words: "passphrase password export" },
  { tab: "privacy", find: "Fictional example bills", label: "Sample data", words: "demo examples remove delete clear load" },
  { tab: "privacy", find: "Send feedback", words: "beta report bug contact" },
  { tab: "privacy", find: "Privacy mode", words: "blur redact hide screen sharing" },
  { tab: "privacy", find: "Snapshots", words: "undo restore earlier copy" },
  { tab: "privacy", find: "Export a filtered list", words: "csv xero quickbooks accounting" },
  { tab: "privacy", find: "Bills by email", words: "gmail inbox forward" },
  { tab: "privacy", find: "Lock", words: "password passphrase passkey encrypt vault security sign in" },
  { tab: "privacy", find: "Restore from a backup or export a CSV", words: "import" },
  { tab: "privacy", find: "Storage and error report", label: "Diagnostics", words: "debug" },
  { tab: "privacy", find: "Delete everything", words: "erase remove all data danger zone reset" },
];

/** Disclosures that start closed, keyed by the entry inside them. */
const INSIDE: Record<string, string> = { "Storage and error report": "Diagnostics", "Delete everything": "Danger zone" };
const OPENS = new Set(["Advanced quant parameters", "Export a filtered list", "Restore from a backup or export a CSV"]);

/** Waits for the section to appear (it slides in), opens a closed panel, then scrolls to the setting and flashes it. */
export function revealSetting(find: string, tries = 30) {
  const root = document.querySelector("[data-settings-content]");
  const all = [...(root?.querySelectorAll<HTMLElement>("h2,h3,label,p,span,button") ?? [])];
  const match = (text: string) => all.find((e) => e.textContent?.trim() === text) ?? all.find((e) => e.textContent?.trim().startsWith(text));
  const disclosure = INSIDE[find] ?? (OPENS.has(find) ? find : null);
  if (disclosure) {
    const toggle = match(disclosure)?.closest<HTMLButtonElement>("button[aria-expanded]");
    if (toggle?.getAttribute("aria-expanded") === "false") { toggle.click(); setTimeout(() => revealSetting(find, tries - 1), 250); return; }
  }
  const el = match(find);
  // Not there yet, or still hidden behind the phone's list of sections: try again shortly.
  if (!el || !el.getClientRects().length) { if (tries > 0) setTimeout(() => revealSetting(find, tries - 1), 50); return; }
  el.scrollIntoView({ block: "center" });
  const row = el.closest<HTMLElement>(".px-4, section") ?? el;
  row.animate([{ backgroundColor: "color-mix(in srgb, var(--primary) 18%, transparent)" }, { backgroundColor: "transparent" }], { duration: 1600, easing: "ease-in" });
}

export function SettingsSearch({ value, onChange, links, onPick, onShortcuts }: { value: string; onChange: (v: string) => void; links: readonly { href: string; label: string }[]; onPick: (tab: SettingsTab, find: string) => void; onShortcuts: () => void }) {
  const words = value.toLowerCase().split(/\s+/).filter(Boolean);
  const hit = (text: string) => words.every((w) => text.toLowerCase().includes(w));
  // Matches on the name come before matches that only hit the extra words.
  const found = ENTRIES.filter((e) => hit(`${e.label ?? ""} ${e.find} ${e.words ?? ""} ${TAB_NAMES[e.tab]}`)).sort((a, b) => Number(hit(b.label ?? b.find)) - Number(hit(a.label ?? a.find)));
  const pages = links.filter((l) => hit(l.label));
  const theme = hit("dark mode light theme appearance");
  const keys = hit("keyboard shortcuts");
  const none = !found.length && !pages.length && !theme && !keys;
  return (
    <div className="grid gap-3">
      <div className="relative">
        <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <input type="search" aria-label="Search settings" placeholder="Search settings" className={cn(fieldClass, "w-full pl-9")} value={value} onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Escape") onChange(""); if (e.key === "Enter" && words.length && found[0]) onPick(found[0].tab, found[0].find); }} />
      </div>
      {words.length > 0 && (none ? <p role="status" className="px-1 text-sm text-muted-foreground">No settings match “{value.trim()}”.</p> : (
        <ul aria-label="Search results" className="divide-y divide-border rounded-xl bg-card">
          {found.map((e) => (
            <li key={`${e.tab}-${e.find}`}>
              <button type="button" onClick={() => onPick(e.tab, e.find)} className={cn(menuRow, "min-h-14 rounded-none!")}>
                <span className="min-w-0"><span className="block text-[0.9375rem] font-semibold">{e.label ?? e.find}</span><span className="block text-sm text-muted-foreground">{TAB_NAMES[e.tab]}</span></span>
              </button>
            </li>
          ))}
          {theme && <li><DarkModeRow /></li>}
          {keys && <li className="max-lg:hidden"><button type="button" onClick={onShortcuts} className={cn(menuRow, "min-h-14 w-full cursor-pointer rounded-none! text-[0.9375rem] font-semibold")}>Keyboard shortcuts</button></li>}
          {pages.map((l) => <li key={l.href}><Link href={l.href} className={cn(menuRow, "min-h-14 rounded-none! text-[0.9375rem] font-semibold")}>{l.label}</Link></li>)}
        </ul>
      ))}
    </div>
  );
}
