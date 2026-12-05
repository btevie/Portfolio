"use client";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Modal } from "@/components/ui";
import { actions } from "@/lib/data/store";

const EVENT = "overbill:shortcuts";
export const openShortcuts = () => window.dispatchEvent(new Event(EVENT));
const noop = () => () => {};

const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

/** ⌘Z / ⇧⌘Z undo and redo, and ? for the list of keys. Silent while typing, and while another dialog or menu is open. */
export function Shortcuts() {
  const [open, setOpen] = useState(false);
  const mac = useSyncExternalStore(noop, () => /Mac|iPhone|iPad/.test(navigator.platform), () => true);
  useEffect(() => {
    const show = () => setOpen(true);
    const key = (e: KeyboardEvent) => {
      if (e.isComposing || e.defaultPrevented || typing(e.target) || document.querySelector('[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"][data-open]')) return;
      const k = e.key.toLowerCase();
      if ((e.metaKey || e.ctrlKey) && !e.altKey && (k === "z" || (k === "y" && e.ctrlKey))) { e.preventDefault(); if (k === "y" || e.shiftKey) actions.redo(); else actions.undo(); }
      else if (e.key === "?" && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); setOpen(true); }
    };
    window.addEventListener("keydown", key);
    window.addEventListener(EVENT, show);
    return () => { window.removeEventListener("keydown", key); window.removeEventListener(EVENT, show); };
  }, []);
  const mod = mac ? "⌘" : "Ctrl";
  const groups: [string, [string[], string][]][] = [
    ["Anywhere", [[[mod, "K"], "Search and jump"], [[mod, "Z"], "Undo"], [["⇧", mod, "Z"], "Redo"], [["?"], "Show this list"], [["Esc"], "Close a dialog, menu or message"]]],
    ["Moving around", [[["Tab"], "Next control"], [["⇧", "Tab"], "Previous control"], [["Enter"], "Open or press"], [["↑", "↓"], "Move through search results and menus"]]],
    ["On an invoice", [[["J", "K"], "Next or previous finding"], [["C"], "Confirm"], [["X"], "Dismiss"], [["O"], "Reopen"], [["P"], "Mark paid"]]],
  ];
  return (
    <Modal open={open} onClose={() => setOpen(false)} title="Keyboard shortcuts">
      {groups.map(([title, rows]) => (
        <section key={title}>
          <h3 className="text-xs font-semibold text-muted-foreground">{title}</h3>
          <dl className="mt-1 divide-y divide-border">
            {rows.map(([keys, what]) => (
              <div key={what} className="flex items-center justify-between gap-4 py-1.5">
                <dt>{what}</dt>
                <dd className="flex gap-1">{keys.map((x) => <kbd key={x} className="min-w-7 rounded-md border bg-muted px-1.5 py-0.5 text-center text-xs">{x}</kbd>)}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </Modal>
  );
}
