/// <reference lib="webworker" />
import { KeyStore, type KeySpec } from "./key-store";

/**
 * Dedicated crypto worker. Keys exist only in this closure; the page thread sends secrets in and gets ciphertext, plaintext
 * and small integer handles back. It has no network code and never receives a key.
 */
const store = new KeyStore();
type Msg =
  | { id: number; op: "derive"; spec: KeySpec }
  | { id: number; op: "encrypt"; handle: number; plaintext: string; aad: Uint8Array | null }
  | { id: number; op: "decrypt"; handle: number; iv: Uint8Array; data: Uint8Array; aad: Uint8Array | null }
  | { id: number; op: "drop"; handle: number }
  | { id: number; op: "clear" };

self.onmessage = async (e: MessageEvent<Msg>) => {
  const m = e.data;
  const reply = (value: unknown, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage({ id: m.id, ok: true, value }, transfer);
  try {
    if (m.op === "derive") reply(await store.derive(m.spec));
    else if (m.op === "encrypt") { const r = await store.encrypt(m.handle, m.plaintext, m.aad); reply(r, [r.iv.buffer, r.data.buffer]); }
    else if (m.op === "decrypt") reply(await store.decrypt(m.handle, m.iv, m.data, m.aad));
    else if (m.op === "drop") { store.drop(m.handle); reply(true); }
    else { store.clear(); reply(true); }
  } catch (err) {
    (self as unknown as Worker).postMessage({ id: m.id, ok: false, error: err instanceof Error ? err.message : "crypto error" });
  }
};
