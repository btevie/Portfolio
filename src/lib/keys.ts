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
  s: { href: "/settings", label: "Settings" },
  r: { href: "/subscriptions", label: "Subscriptions" },
};
