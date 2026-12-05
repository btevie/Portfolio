/** j / k step through the findings on screen; arrow keys do the same once a finding has focus. Returns the cleanup. */
export function findingKeys(): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
    const el = e.target as HTMLElement | null;
    if (el?.closest("input, textarea, select, [contenteditable='true'], [role='dialog'], [role='tablist'], [role='listbox']") || document.querySelector("[role='dialog']")) return;
    const cards = [...document.querySelectorAll<HTMLElement>("[data-finding]")].filter((c) => c.offsetParent !== null);
    const at = cards.indexOf(document.activeElement as HTMLElement);
    const step = e.key === "j" || (e.key === "ArrowDown" && at >= 0) ? 1 : e.key === "k" || (e.key === "ArrowUp" && at >= 0) ? -1 : 0;
    if (!step || !cards.length) return;
    e.preventDefault();
    const next = cards[at < 0 ? 0 : Math.max(0, Math.min(cards.length - 1, at + step))];
    next.focus();
    next.scrollIntoView({ block: "nearest" });
  };
  window.addEventListener("keydown", onKey);
  return () => window.removeEventListener("keydown", onKey);
}
