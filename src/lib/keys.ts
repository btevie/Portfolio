/** True when a keystroke belongs to whatever the person is typing in, so no single-key or global shortcut may act on it. */
export function isTyping(target: EventTarget | null): boolean {
  if (typeof HTMLElement === "undefined" || !(target instanceof HTMLElement)) return false;
  return target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || !!target.closest('[role="textbox"],[role="combobox"],[contenteditable="true"]');
}
