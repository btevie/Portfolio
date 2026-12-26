/** After Back or Undo, shows the person the row they were on: scrolled into view and briefly marked. */

const ROW = "[data-row], [data-queue-id], li, tr";

export function markRow(el: HTMLElement) {
  const box = el.getBoundingClientRect();
  if (box.top < 0 || box.bottom > window.innerHeight) el.scrollIntoView({ block: "center" });
  el.classList.remove("cited");
  void el.offsetWidth; // restart the flash when the same row is marked twice
  el.classList.add("cited");
  setTimeout(() => el.classList.remove("cited"), 2500);
}

export const rowOf = (node: Node | null): HTMLElement | null => (node instanceof Element ? node : node?.parentElement)?.closest<HTMLElement>(`#main :is(${ROW})`) ?? null;

/** Runs a change (an undo) and marks the row it brought back or altered. A returned row wins over one whose text changed. */
export function markChanged(run: () => void) {
  const main = document.getElementById("main");
  if (!main) { run(); return; }
  const added: Node[] = [], changed: Node[] = [];
  const watch = new MutationObserver((list) => {
    for (const m of list) { if (m.type === "characterData") changed.push(m.target); else { added.push(...m.addedNodes); changed.push(m.target); } }
  });
  watch.observe(main, { childList: true, characterData: true, subtree: true });
  run();
  setTimeout(() => {
    watch.disconnect();
    const isRow = (n: Node): n is HTMLElement => n instanceof HTMLElement && n.matches(ROW);
    const row = added.find(isRow) ?? changed.map(rowOf).find((r) => r !== null);
    if (row?.isConnected) markRow(row);
  }, 120);
}

/** Where a row was opened from. In memory only. */
let left: { from: string; to: string; href: string } | null = null;

export function rememberRowClick(target: EventTarget | null) {
  if (!(target instanceof Element)) return;
  const row = rowOf(target);
  if (!row) return;
  const href = (target.closest("a[href]") ?? row.querySelector("a[href]"))?.getAttribute("href");
  if (href?.startsWith("/")) left = { from: location.pathname, to: new URL(href, location.origin).pathname, href };
}

/** Call on every path change with the path just left. Marks the row when the person has come back from it. Returns a cancel. */
export function returnToRow(path: string, previous: string): () => void {
  if (!left || path !== left.from || previous !== left.to) return () => {};
  const { href } = left;
  left = null;
  let tries = 0, timer: ReturnType<typeof setTimeout>;
  const look = () => {
    // A list is often drawn twice (table and phone list): take the one that is on screen.
    const link = [...document.querySelectorAll<HTMLElement>(`#main a[href="${CSS.escape(href)}"]`)].find((l) => l.getClientRects().length > 0);
    const row = link && rowOf(link);
    if (link && row) { markRow(row); link.focus({ preventScroll: true }); return; }
    if (++tries < 20) timer = setTimeout(look, 100);
  };
  timer = setTimeout(look, 60);
  return () => clearTimeout(timer);
}
