/** True while the person is typing or picking a value, when single keys and app shortcuts must keep out of the way. */
export function isTypingTarget(t: EventTarget | null): boolean {
  if (typeof HTMLElement === "undefined" || !(t instanceof HTMLElement)) return false;
  if (t.isContentEditable || t.tagName === "TEXTAREA" || t.tagName === "SELECT") return true;
  return t.tagName === "INPUT" && !/^(checkbox|radio|button|submit|reset|range|color)$/.test((t as HTMLInputElement).type);
}

/** "g" then one of these opens a section. */
export const GO_KEYS: Record<string, { href: string; label: string }> = {
  h: { href: "/dashboard", label: "Home" },
  b: { href: "/invoices", label: "Bills" },
  v: { href: "/vendors", label: "Vendors" },
  t: { href: "/todo", label: "To-do" },
  d: { href: "/disputes", label: "Disputes" },
  q: { href: "/findings", label: "Findings queue" },
  s: { href: "/settings", label: "Settings" },
};

/** Rows in a list that j/k and the arrow keys move through. A row carries `data-nav-row`; a button inside it carries `data-key-action`. */
export type RowAction = "pushback" | "cancel";
export const ROW_ACTION_KEYS: Readonly<Record<string, RowAction>> = { p: "pushback", w: "cancel" };

/** Index after pressing a navigation key, clamped to the list. -1 means nothing is selected yet: j goes to the first row, k to the last, and the scrolling keys are left alone. Null for any other key. */
export function moveRow(index: number, count: number, key: string): number | null {
  if (count <= 0) return null;
  const k = key.length === 1 ? key.toLowerCase() : key;
  // Arrows, Home and End scroll the page until a row has focus; only j and k start the walk.
  if (index < 0 && k !== "j" && k !== "k") return null;
  if (k === "j" || k === "ArrowDown") return index < 0 ? 0 : Math.min(index + 1, count - 1);
  if (k === "k" || k === "ArrowUp") return index < 0 ? count - 1 : Math.max(index - 1, 0);
  if (k === "Home") return 0;
  if (k === "End") return count - 1;
  return null;
}

/** The keys shown in the "?" list for lists of bills and plans. Kept here so the help and the handler cannot drift apart. */
export const LIST_SHORTCUTS: [string[], string][] = [
  [["J", "↓"], "Next row"], [["K", "↑"], "Previous row"], [["Enter"], "Open the row"],
  [["P"], "Push back on the row's price rise"], [["W"], "Mark the row as want to cancel"],
  [["F"], "Focus the filters"], [["/"], "Focus the search"],
];
