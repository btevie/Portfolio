"use client";
import { Moon, Sun } from "lucide-react";
import { useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";

const KEY = "overbill:theme";
const listeners = new Set<() => void>();
const get = () => (document.documentElement.dataset.theme === "light" ? "light" : "dark");
const apply = (t: string) => {
  document.documentElement.dataset.theme = t;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", t === "dark" ? "#020617" : "#f6f8fb");
};
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  // Another tab switched the theme: follow it, so two open tabs never disagree.
  const onStorage = (e: StorageEvent) => { if (e.key === KEY && (e.newValue === "light" || e.newValue === "dark")) { apply(e.newValue); cb(); } };
  window.addEventListener("storage", onStorage);
  return () => { listeners.delete(cb); window.removeEventListener("storage", onStorage); };
};

export function ThemeToggle({ className }: { className?: string }) {
  const theme = useSyncExternalStore(subscribe, get, () => "dark");
  const next = theme === "dark" ? "light" : "dark";
  return (
    <Button variant="ghost" size="icon" className={className} aria-label={`Switch to ${next} mode`} title={`Switch to ${next} mode`}
      onClick={() => {
        document.documentElement.dataset.theme = next;
        try { localStorage.setItem(KEY, next); } catch {}
        document.querySelector('meta[name="theme-color"]')?.setAttribute("content", next === "dark" ? "#020617" : "#f6f8fb");
        listeners.forEach((l) => l());
      }}>
      {theme === "dark" ? <Sun aria-hidden /> : <Moon aria-hidden />}
    </Button>
  );
}
