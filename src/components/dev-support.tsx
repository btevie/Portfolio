"use client";
import { useEffect } from "react";
import { installErrorLog } from "@/lib/diagnostics";

/** App-wide helpers with no visible UI: the local error log, and light colours on paper even when the screen is dark. */
export function DevSupport() {
  useEffect(() => {
    installErrorLog();
    let theme: string | undefined;
    const before = () => { theme = document.documentElement.dataset.theme; document.documentElement.dataset.theme = "light"; };
    const after = () => { if (theme !== undefined) document.documentElement.dataset.theme = theme; };
    window.addEventListener("beforeprint", before); window.addEventListener("afterprint", after);
    return () => { window.removeEventListener("beforeprint", before); window.removeEventListener("afterprint", after); };
  }, []);
  return null;
}
