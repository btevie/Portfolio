"use client";
import { useEffect } from "react";

/** Names the tab after the record on screen, so open tabs differ and a screen reader hears which bill it landed on. */
export function usePageTitle(name: string | undefined, kind: string) {
  useEffect(() => {
    if (!name) return;
    const before = document.title, next = `${kind} ${name} · Overbill`;
    document.title = next;
    return () => { if (document.title === next) document.title = before; };
  }, [name, kind]);
}
