/**
 * Offline licence keys. A key is `OB1.<payload>.<signature>` (base64url): the payload says which plan it unlocks, the signature is Ed25519
 * over the payload bytes. The screen checks it against the public key below, and the server checks it again before making a paid file.
 * The private key lives outside the repo (scripts/make-license.mjs signs with it). A shared or copied key still works: the server
 * checks that a key is genuine and unexpired, not who is using it.
 *
 * The paywall is off until NEXT_PUBLIC_PAYWALL=1, so nothing is locked before there is somewhere to buy a key.
 */
import { useSyncExternalStore } from "react";

export const LICENSE_PUBLIC_KEY = "wJowaU3O-6EXcFZH37qMG7ZZAvIjzkzrd46Hx9qwhzo";
export type Plan = "free" | "pro" | "practice";
export type Feature = "dispute-send" | "dispute-pack" | "bank-track";

export interface LicensePayload { v: 1; plan: Exclude<Plan, "free">; id: string; issued: string; /** ISO date; absent = never expires (one-time licence). */ exp?: string; /** Who it was sold to, shown back to them. */ name?: string }
export type LicenseResult = { ok: true; license: LicensePayload } | { ok: false; reason: "format" | "signature" | "expired" | "unsupported" };

export const paywallOn = () => process.env.NEXT_PUBLIC_PAYWALL === "1";
export const checkoutUrl = () => process.env.NEXT_PUBLIC_CHECKOUT_URL || "/pricing";

const FEATURES: Record<Plan, readonly Feature[]> = {
  free: [],
  pro: ["dispute-send", "dispute-pack", "bank-track"],
  practice: ["dispute-send", "dispute-pack", "bank-track"],
};
export const planAllows = (plan: Plan, f: Feature) => FEATURES[plan].includes(f);

const b64u = (s: string): Uint8Array<ArrayBuffer> => {
  const p = s.replace(/-/g, "+").replace(/_/g, "/"); const bin = atob(p + "=".repeat((4 - (p.length % 4)) % 4));
  const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out;
};

export async function verifyLicense(key: string, now = new Date(), publicKey = LICENSE_PUBLIC_KEY): Promise<LicenseResult> {
  const parts = key.trim().split(".");
  if (parts.length !== 3 || parts[0] !== "OB1" || key.length > 2048) return { ok: false, reason: "format" };
  let payload: LicensePayload, sig: Uint8Array<ArrayBuffer>, body: Uint8Array<ArrayBuffer>;
  try { body = b64u(parts[1]); sig = b64u(parts[2]); payload = JSON.parse(new TextDecoder().decode(body)) as LicensePayload; } catch { return { ok: false, reason: "format" }; }
  if (payload?.v !== 1 || (payload.plan !== "pro" && payload.plan !== "practice") || typeof payload.id !== "string") return { ok: false, reason: "format" };
  try {
    const k = await crypto.subtle.importKey("raw", b64u(publicKey), { name: "Ed25519" }, false, ["verify"]);
    if (!(await crypto.subtle.verify({ name: "Ed25519" }, k, sig, body))) return { ok: false, reason: "signature" };
  } catch { return { ok: false, reason: "unsupported" }; }
  // A date-only expiry is good through the end of that day (UTC), not only until it starts.
  if (payload.exp && !(Date.parse(payload.exp) + (/^\d{4}-\d{2}-\d{2}$/.test(payload.exp) ? 86_399_999 : 0) >= now.getTime())) return { ok: false, reason: "expired" };
  return { ok: true, license: payload };
}

const KEY = "overbill.license";
/** The key as typed, to send with a request the server has to check. */
export const storedLicenseKey = (): string => { try { return localStorage.getItem(KEY) ?? ""; } catch { return ""; } };
const listeners = new Set<() => void>();
let cached: LicensePayload | null = null;
const emit = () => listeners.forEach((l) => l());

/** Re-checks the stored key on start, so an expired or tampered one stops working. */
export async function loadLicense(): Promise<void> {
  let raw: string | null = null;
  try { raw = localStorage.getItem(KEY); } catch { /* storage blocked: stay on the free plan */ }
  const r = raw ? await verifyLicense(raw) : null;
  cached = r?.ok ? r.license : null;
  emit();
}
export async function activateLicense(key: string): Promise<LicenseResult> {
  const r = await verifyLicense(key);
  if (r.ok) { try { localStorage.setItem(KEY, key.trim()); } catch { /* kept for this session only */ } cached = r.license; emit(); }
  return r;
}
export function removeLicense(): void { try { localStorage.removeItem(KEY); } catch { /* nothing stored */ } cached = null; emit(); }

const subscribe = (l: () => void) => { listeners.add(l); if (listeners.size === 1 && cached === null) void loadLicense(); return () => { listeners.delete(l); }; };
export const useLicense = (): LicensePayload | null => useSyncExternalStore(subscribe, () => cached, () => null);
export const usePlan = (): Plan => useLicense()?.plan ?? "free";
/** True when the feature is open to this person: the paywall is off, or their plan includes it. */
export function useCan(f: Feature): boolean { const plan = usePlan(); return !paywallOn() || planAllows(plan, f); }

export const REASON_TEXT: Record<Exclude<LicenseResult, { ok: true }>["reason"], string> = {
  format: "That doesn't look like an Overbill key. Paste the whole thing, starting with OB1.",
  signature: "This key isn't valid. Check it for a typo, or ask for a new one.",
  expired: "This key has expired.",
  unsupported: "This browser can't check keys. Update it, or try another browser.",
};
