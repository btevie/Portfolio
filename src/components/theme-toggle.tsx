"use client";
import { Moon, Sun } from "lucide-react";
import { useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";

const KEY = "overbill:theme";
const THEME_COLOR = { dark: "#1f1519", light: "#fff6f4" } as const;
const listeners = new Set<() => void>();
const get = () => (document.documentElement.dataset.theme === "dark" ? "dark" : "light");
const setThemeColor = (t: string) => {
  document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => meta.setAttribute("content", t === "dark" ? THEME_COLOR.dark : THEME_COLOR.light));
};
const apply = (t: string) => {
  document.documentElement.dataset.theme = t;
  setThemeColor(t);
};
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  // Another tab switched the theme: follow it, so two open tabs never disagree.
  const onStorage = (e: StorageEvent) => { if (e.key === KEY && (e.newValue === "light" || e.newValue === "dark")) { apply(e.newValue); cb(); } };
  window.addEventListener("storage", onStorage);
  return () => { listeners.delete(cb); window.removeEventListener("storage", onStorage); };
};

export function ThemeToggle({ className }: { className?: string }) {
  const theme = useSyncExternalStore(subscribe, get, () => "light");
  const next = theme === "dark" ? "light" : "dark";
  return (
    <Button variant="ghost" size="icon" className={className} aria-label={`Switch to ${next} mode`} title={`Switch to ${next} mode`}
      onClick={() => {
        apply(next);
        try { localStorage.setItem(KEY, next); } catch { /* storage blocked: the choice still applies until the tab closes */ }
        listeners.forEach((l) => l());
      }}>
      {theme === "dark" ? <Sun aria-hidden /> : <Moon aria-hidden />}
    </Button>
  );
}

/** The same switch as a menu row, for phones where the header has no room for another button. */
export function ThemeMenuItem({ className }: { className?: string }) {
  const theme = useSyncExternalStore(subscribe, get, () => "light");
  const next = theme === "dark" ? "light" : "dark";
  return (
    <button type="button" role="menuitem" className={className} onClick={() => { apply(next); try { localStorage.setItem(KEY, next); } catch { /* storage blocked: the choice still applies until the tab closes */ } listeners.forEach((l) => l()); }}>
      {next === "dark" ? <Moon className="size-4 text-muted-foreground" aria-hidden /> : <Sun className="size-4 text-muted-foreground" aria-hidden />}Switch to {next} mode
    </button>
  );
}

/** The Settings list row: a labelled switch for dark mode. */
export function DarkModeRow() {
  const theme = useSyncExternalStore(subscribe, get, () => "light");
  return (
    <div className="flex min-h-16 items-center gap-3 px-4 py-3">
      <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-full bg-muted"><Moon className="size-5" /></span>
      <label htmlFor="dark-mode" className="min-w-0 flex-1 cursor-pointer text-[0.9375rem] font-semibold">Dark mode</label>
      <Switch id="dark-mode" checked={theme === "dark"} onCheckedChange={(on) => { const t = on ? "dark" : "light"; apply(t); try { localStorage.setItem(KEY, t); } catch { /* storage blocked: the choice still applies until the tab closes */ } listeners.forEach((l) => l()); }} />
    </div>
  );
}
