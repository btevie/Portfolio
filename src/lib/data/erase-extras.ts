"use client";
import { clearIntake } from "../ingest/intake-keep";
import { mirrorClear } from "./idb-mirror";
import { clearSeenFlag } from "../eviction";
import { forgetRecon } from "../recon/store";

/** What Overbill keeps outside the main saved state. "Erase everything" has to reach these too, or it is not everything. */
const EXTRA_KEYS = ["overbill:draft", "overbill:recon", "overbill:vault-side:overbill:recon", "overbill:quant-cache", "overbill:vault-side:overbill:quant-cache", "overbill-ws", "overbill:ref-salt", "overbill:conflict-mine", "overbill:agent-journal"];
const isExtra = (k: string) => EXTRA_KEYS.some((n) => k === n || k.startsWith(`${n}:`) || k.startsWith(`${n}-`));

export function deleteMedicalVault(): Promise<boolean> {
  if (typeof indexedDB === "undefined") return Promise.resolve(true);
  return new Promise((done) => {
    const r = indexedDB.deleteDatabase("overbill-medical");
    r.onsuccess = () => done(true);
    r.onerror = () => done(false);
    r.onblocked = () => done(false); // another tab holds it open: it goes when that tab closes, but it is not gone yet
  });
}

/** Removes statements, parked workspaces, the medical vault and the earlier daily copies. Resolves false if something may still be there. */
export async function eraseExtras(): Promise<boolean> {
  let ok = true;
  try { for (const k of Object.keys(window.localStorage)) if (isExtra(k)) window.localStorage.removeItem(k); } catch { ok = false; }
  forgetRecon();
  clearSeenFlag(); // erasing on purpose must not read as "the browser cleared it" later
  const intake = typeof indexedDB === "undefined" ? Promise.resolve(true) : clearIntake().then(() => true, () => false);
  const rest = await Promise.all([intake, mirrorClear(), deleteMedicalVault()]);
  return ok && rest.every(Boolean);
}
