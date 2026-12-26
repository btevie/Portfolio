import { describe, expect, it } from "vitest";
import { PENDING_KEY, clearChainPending, markChainPending, takeChainPending } from "./state-ledger";
import { DRAFT_KEEP_MS, DRAFT_MAX_AGE_MS, loadDraft, saveDraft } from "./session-draft";
import { isPasskeyDeclined } from "./data/vault-session";
import { CHECKOUT_NOTE_MS, checkoutPending, clearCheckoutNote, markCheckoutStarted } from "./license-store";

const memory = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), key: (i: number) => [...m.keys()][i] ?? null, get length() { return m.size; } }; };

describe("a save that was cut off", () => {
  it("excuses one mismatch, once", () => {
    const s = memory();
    expect(takeChainPending(s)).toBe(false);
    markChainPending(s);
    expect(s.getItem(PENDING_KEY)).not.toBeNull();
    expect(takeChainPending(s)).toBe(true);
    expect(takeChainPending(s)).toBe(false);
  });
  it("leaves no marker after a save that finished", () => {
    const s = memory();
    markChainPending(s); clearChainPending(s);
    expect(takeChainPending(s)).toBe(false);
  });
});

describe("drafts that outlive the app being closed", () => {
  const ok = (x: unknown): x is string => typeof x === "string";
  it("are kept for days in the durable store but not in the session one", () => {
    const s = memory(), t0 = 1_000_000_000_000;
    saveDraft(s, "paste", "Invoice 123", t0);
    const threeDays = t0 + 3 * 24 * 3_600_000;
    expect(loadDraft(s, "paste", ok, threeDays, DRAFT_KEEP_MS)).toBe("Invoice 123");
    saveDraft(s, "paste", "Invoice 123", t0);
    expect(loadDraft(s, "paste", ok, threeDays, DRAFT_MAX_AGE_MS)).toBeNull(); // the old six-hour rule still applies to session drafts
  });
  it("are dropped after the longer limit too", () => {
    const s = memory(), t0 = 1_000_000_000_000;
    saveDraft(s, "paste", "x", t0);
    expect(loadDraft(s, "paste", ok, t0 + DRAFT_KEEP_MS + 1, DRAFT_KEEP_MS)).toBeNull();
  });
});

describe("Face ID that did not confirm", () => {
  it("is told apart from a wrong secret", () => {
    for (const name of ["NotAllowedError", "AbortError", "TimeoutError"]) expect(isPasskeyDeclined(Object.assign(new Error("x"), { name }))).toBe(true);
    expect(isPasskeyDeclined(new Error("This passkey does not open this data."))).toBe(false);
    expect(isPasskeyDeclined(null)).toBe(false);
  });
});

describe("an interrupted checkout", () => {
  it("reminds for three days when no key has been added, then stops", () => {
    const store = memory();
    Object.defineProperty(globalThis, "localStorage", { value: store, configurable: true });
    const t0 = Date.now();
    expect(checkoutPending(t0)).toBe(false);
    markCheckoutStarted(t0);
    expect(checkoutPending(t0 + 3_600_000)).toBe(true);
    expect(checkoutPending(t0 + CHECKOUT_NOTE_MS + 1)).toBe(false);
    clearCheckoutNote();
    expect(checkoutPending(t0 + 1000)).toBe(false);
  });
});
