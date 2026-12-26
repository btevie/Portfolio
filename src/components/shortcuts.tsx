"use client";
import { markChanged } from "@/lib/row-return";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Modal } from "@/components/ui";
import { actions } from "@/lib/data/store";
import { useRouter } from "next/navigation";
import { GO_KEYS, LIST_SHORTCUTS, ROW_ACTION_KEYS, isTypingTarget, moveRow } from "@/lib/keys";

const EVENT = "overbill:shortcuts";
export const openShortcuts = () => window.dispatchEvent(new Event(EVENT));
const noop = () => () => {};

/** ⌘Z / ⇧⌘Z undo and redo, and ? for the list of keys. Silent while typing, and while another dialog or menu is open. */
export function Shortcuts() {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const mac = useSyncExternalStore(noop, () => /Mac|iPhone|iPad/.test(navigator.platform), () => true);
  useEffect(() => {
    let goAt = 0; // when "g" was pressed, waiting for the second key
    const show = () => setOpen(true);
    const key = (e: KeyboardEvent) => {
      if (e.isComposing || e.defaultPrevented || isTypingTarget(e.target) || document.querySelector('[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"][data-open]')) return;
      const k = e.key.toLowerCase();
      if ((e.metaKey || e.ctrlKey) && !e.altKey && (k === "z" || (k === "y" && e.ctrlKey))) { e.preventDefault(); markChanged(() => { if (k === "y" || e.shiftKey) actions.redo(); else actions.undo(); }); }
      else if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      else if (e.key === "?") { e.preventDefault(); setOpen(true); }
      else if (goAt && Date.now() - goAt < 1500 && GO_KEYS[k]) { e.preventDefault(); e.stopImmediatePropagation(); goAt = 0; router.push(GO_KEYS[k].href); }
      else if (k === "g") goAt = Date.now();
      else if (document.querySelector("[data-nav-row]") && (moveRow(0, 2, e.key) !== null || ROW_ACTION_KEYS[k] || k === "f" || e.key === "Enter")) {
        const rows = [...document.querySelectorAll<HTMLElement>("[data-nav-row]")].filter((r) => r.offsetParent !== null);
        const here = rows.findIndex((r) => r === document.activeElement || r.contains(document.activeElement));
        const to = moveRow(here, rows.length, e.key);
        if (to !== null) { e.preventDefault(); rows[to]?.focus(); rows[to]?.scrollIntoView({ block: "nearest" }); }
        else if (ROW_ACTION_KEYS[k] && here >= 0) { const b = rows[here].querySelector<HTMLElement>(`[data-key-action="${ROW_ACTION_KEYS[k]}"]`); if (b) { e.preventDefault(); b.click(); } }
        else if (e.key === "Enter" && here >= 0 && document.activeElement === rows[here]) { const a = rows[here].querySelector<HTMLElement>("a[href]"); if (a) { e.preventDefault(); a.click(); } }
        else if (k === "f") { const f = document.querySelector<HTMLElement>("[data-filter-focus]"); if (f) { e.preventDefault(); f.focus(); } }
      }
      else if (e.key === "/") { const box = [...document.querySelectorAll<HTMLInputElement>('input[type="search"]')].find((i) => i.offsetParent !== null); if (box) { e.preventDefault(); box.focus(); } }
    };
    window.addEventListener("keydown", key);
    window.addEventListener(EVENT, show);
    return () => { window.removeEventListener("keydown", key); window.removeEventListener(EVENT, show); };
  }, [router]);
  const mod = mac ? "⌘" : "Ctrl";
  const groups: [string, [string[], string][]][] = [
    ["Anywhere", [[[mod, "K"], "Search and jump"], [[mod, "Z"], "Undo"], [["⇧", mod, "Z"], "Redo"], [["?"], "Show this list"], [["Esc"], "Close a dialog, menu or message"]]],
    ["Go to", [...Object.entries(GO_KEYS).map(([k, g]): [string[], string] => [["G", k.toUpperCase()], g.label]), [["/"], "Search this page"]]],
    ["Moving around", [[["Tab"], "Next control"], [["⇧", "Tab"], "Previous control"], [["Enter"], "Open or press"], [["↑", "↓"], "Move through search results and menus"]]],
    ["In a list of bills or plans", LIST_SHORTCUTS],
    ["On a bill", [[["J", "K"], "Next or previous finding"], [["C"], "Confirm"], [["X"], "Dismiss"], [["O"], "Reopen"], [["P"], "Mark paid"]]],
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
