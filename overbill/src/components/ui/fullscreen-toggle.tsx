"use client";
import { Maximize2, Minimize2 } from "lucide-react";
import { useSyncExternalStore } from "react";
import { cn } from "@/lib/cn";

const subscribe = (cb: () => void) => { document.addEventListener("fullscreenchange", cb); return () => document.removeEventListener("fullscreenchange", cb); };

/** Whole-page full screen (the browser's own). Hidden where the browser has none, such as iPhone Safari. Esc leaves, as always. */
export function FullscreenToggle({ className }: { className?: string }) {
  const on = useSyncExternalStore(subscribe, () => !!document.fullscreenElement, () => false);
  const can = useSyncExternalStore(() => () => {}, () => document.fullscreenEnabled === true, () => false);
  if (!can) return null;
  const Icon = on ? Minimize2 : Maximize2;
  return (
    <button type="button" aria-pressed={on} aria-label={on ? "Exit full screen" : "Enter full screen"} data-detent
      onClick={() => { (on ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {}); }}
      className={cn("grid size-11 cursor-pointer place-items-center rounded-full text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring", className)}>
      <Icon className="size-4" aria-hidden />
    </button>
  );
}
