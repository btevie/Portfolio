"use client";
/** The licence saved in this browser and the hooks that read it. Kept apart from license.ts, which the server also imports. */
import { useSyncExternalStore } from "react";
import { paywallOn, planAllows, verifyLicense, type Feature, type LicensePayload, type LicenseResult, type Plan } from "./license";

const KEY = "overbill.license";
/** The key as typed, to send with a request the server has to check. */
let sessionKey = ""; // set when storage refused to keep it
export const storedLicenseKey = (): string => { try { return localStorage.getItem(KEY) ?? sessionKey; } catch { return sessionKey; } };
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
  if (r.ok) { try { localStorage.setItem(KEY, key.trim()); sessionKey = ""; } catch { sessionKey = key.trim(); /* kept for this session only */ } cached = r.license; emit(); }
  return r;
}
export function removeLicense(): void { try { localStorage.removeItem(KEY); } catch { /* nothing stored */ } sessionKey = ""; cached = null; emit(); }

const subscribe = (l: () => void) => { listeners.add(l); if (listeners.size === 1 && cached === null) void loadLicense(); return () => { listeners.delete(l); }; };
export const useLicense = (): LicensePayload | null => useSyncExternalStore(subscribe, () => cached, () => null);
export const usePlan = (): Plan => useLicense()?.plan ?? "free";
/** True when the feature is open to this person: the paywall is off, or their plan includes it. */
export function useCan(f: Feature): boolean { const plan = usePlan(); return !paywallOn() || planAllows(plan, f); }
