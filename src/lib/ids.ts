/** Non-secret unique ids. `crypto.randomUUID` only exists in secure contexts (HTTPS / localhost), so fall back. */
export function newId(): string {
  const c = globalThis.crypto;
  if (c?.randomUUID) return c.randomUUID();
  const b = new Uint8Array(16);
  if (!c?.getRandomValues) throw new Error("This browser has no secure random source, so Overbill cannot create ids safely.");
  c.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}
