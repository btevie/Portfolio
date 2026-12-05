"use client";
import { Moon, Sun } from "lucide-react";
import { useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";

const KEY = "overbill:theme";
const listeners = new Set<() => void>();
const get = () => (document.documentElement.dataset.theme === "dark" ? "dark" : "light");
const apply = (t: string) => {
  document.documentElement.dataset.theme = t;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", t === "dark" ? "#0f1112" : "#f1f4f2");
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
        document.documentElement.dataset.theme = next;
        try { localStorage.setItem(KEY, next); } catch {}
        document.querySelector('meta[name="theme-color"]')?.setAttribute("content", next === "dark" ? "#0f1112" : "#f1f4f2");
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
    <button type="button" role="menuitem" className={className} onClick={() => { apply(next); try { localStorage.setItem(KEY, next); } catch {} listeners.forEach((l) => l()); }}>
      {next === "dark" ? <Moon className="size-4 text-muted-foreground" aria-hidden /> : <Sun className="size-4 text-muted-foreground" aria-hidden />}Switch to {next} mode
    </button>
  );
}
