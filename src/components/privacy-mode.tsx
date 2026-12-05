"use client";
import { Eye, EyeOff } from "lucide-react";
import { useEffect, useMemo } from "react";
import { cn } from "@/lib/cn";
import { useAppState } from "@/lib/data/store";
import { setRedact, useRedact } from "@/lib/prefs";
import { hasPrivate, matcher, privateTerms } from "@/lib/redact";

export function PrivacyToggle({ className }: { className?: string }) {
  const on = useRedact();
  return (
    <button type="button" aria-pressed={on} aria-label="Privacy mode" title={on ? "Privacy mode is on" : "Hide personal details for screen sharing"} onClick={() => setRedact(!on)}
      className={cn("grid size-10 shrink-0 cursor-pointer place-items-center rounded-full outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring", className, on && "bg-selected text-background hover:bg-selected")}>
      {on ? <EyeOff className="size-[18px]" aria-hidden /> : <Eye className="size-[18px]" aria-hidden />}
    </button>
  );
}

/** While privacy mode is on, marks every element whose own text holds something personal; the stylesheet blurs it. Only attributes are added, so React's content is never rewritten. */
export function PrivacyGuard() {
  const on = useRedact();
  const state = useAppState();
  const res = useMemo(() => (on ? matcher(privateTerms(state)) : null), [on, state]);
  useEffect(() => {
    if (!res) return;
    const mark = (el: Element) => {
      let own = "";
      for (const n of el.childNodes) if (n.nodeType === Node.TEXT_NODE) own += n.nodeValue;
      el.toggleAttribute("data-pii", own.trim().length > 0 && hasPrivate(own, res));
    };
    const scan = (node: Node) => {
      if (node.nodeType === Node.TEXT_NODE) { if (node.parentElement) mark(node.parentElement); return; }
      if (!(node instanceof Element) || /^(SCRIPT|STYLE)$/.test(node.tagName)) return;
      mark(node);
      for (const el of node.querySelectorAll("*:not(script):not(style)")) mark(el);
    };
    const watch = new MutationObserver((list) => {
      for (const m of list) {
        if (m.type === "characterData") scan(m.target);
        else { if (m.target instanceof Element) mark(m.target); m.addedNodes.forEach(scan); }
      }
    });
    const start = () => {
      scan(document.body);
      watch.observe(document.body, { subtree: true, childList: true, characterData: true });
      document.documentElement.setAttribute("data-redact-ready", "");
      document.documentElement.setAttribute("data-redact-scanned", "");
    };
    // On a fresh page load, wait until it has settled: marking elements React has not hydrated yet would count as a mismatch. The content stays blurred meanwhile.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const settle = () => { timer = setTimeout(start, 400); };
    if (document.documentElement.hasAttribute("data-redact-scanned")) start();
    else if (document.readyState === "complete") settle();
    else window.addEventListener("load", settle, { once: true });
    return () => { clearTimeout(timer); window.removeEventListener("load", settle); watch.disconnect(); document.documentElement.removeAttribute("data-redact-ready"); document.querySelectorAll("[data-pii]").forEach((el) => el.removeAttribute("data-pii")); };
  }, [res]);
  return null;
}
