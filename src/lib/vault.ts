import { randomBytes } from "./crypto-guard";
import { cryptoClient } from "./crypto/client";
import { parseJsonStrict } from "./canonical-json";
export { timingSafeEqual } from "./crypto/constant-time";
/**
 * Passphrase-protected backup files. The key is derived from the passphrase with PBKDF2 and the data is sealed with
 * AES-GCM, all inside the browser. There is no recovery: a forgotten passphrase means the backup cannot be opened.
 */
const ITERATIONS = 600_000;
const MAGIC = "overbill-encrypted-backup";

const b64 = (b: Uint8Array) => { let s = ""; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); };
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export const MIN_PASSPHRASE = 12;
const VERSION = 2;
const MIN_ITERATIONS_V2 = 600_000;
const aad = (version: number, iterations: number) => new TextEncoder().encode(`${MAGIC}|v${version}|PBKDF2-SHA256|AES-256-GCM|${iterations}`);

export function isEncryptedBackup(raw: string): boolean {
  try { const x = JSON.parse(raw); return x !== null && typeof x === "object" && x.format === MAGIC; } catch { return false; }
}

/** Returns a reason to refuse the passphrase, or null. Length is the hard rule; obvious patterns are refused too. */
export function passphraseProblem(p: string): string | null {
  if (p.length < MIN_PASSPHRASE) return `Use a passphrase of at least ${MIN_PASSPHRASE} characters.`;
  if (new Set(p).size < 5) return "That passphrase repeats the same few characters. Use a longer phrase of several unrelated words.";
  if (/^(?:password|passphrase|123456789|qwertyuiop|abcdefghijkl|letmein)/i.test(p.replace(/\s+/g, ""))) return "That passphrase is too easy to guess. Use a longer phrase of several unrelated words.";
  return null;
}

export async function encryptBackup(json: string, passphrase: string): Promise<string> {
  const weak = passphraseProblem(passphrase);
  if (weak) throw new Error(weak);
  const salt = randomBytes(16); // 128-bit, fresh per backup
  // The key is made and used inside the crypto worker (a fresh 96-bit IV is drawn there); this thread only ever sees a handle.
  const handle = await cryptoClient.derive({ kind: "pbkdf2", secret: passphrase, salt, iterations: ITERATIONS });
  try {
    const { iv, data } = await cryptoClient.encrypt(handle, json, aad(VERSION, ITERATIONS));
    return JSON.stringify({ format: MAGIC, version: VERSION, kdf: "PBKDF2-SHA256", iterations: ITERATIONS, salt: b64(salt), iv: b64(iv), data: b64(data) });
  } finally { await cryptoClient.drop(handle); }
}

/** Returns the original JSON, or throws a message safe to show the user. */
export async function decryptBackup(file: string, passphrase: string): Promise<string> {
  let parsed: { format?: string; version?: number; iterations?: number; salt?: string; iv?: string; data?: string };
  try { parsed = parseJsonStrict(file) as typeof parsed; } catch { throw new Error("This isn't an Overbill encrypted backup."); }
  if (!parsed || typeof parsed !== "object" || parsed.format !== MAGIC || typeof parsed.salt !== "string" || typeof parsed.iv !== "string" || typeof parsed.data !== "string" || !parsed.salt || !parsed.iv || !parsed.data) throw new Error("This isn't an Overbill encrypted backup.");
  // As in earlier versions: a missing or out-of-range count means the default, and a huge count in a hostile file is never honoured.
  const version = parsed.version ?? 1;
  if (version !== 1 && version !== VERSION) throw new Error("This backup was made by a newer version of Overbill.");
  const iterations = Number.isInteger(parsed.iterations) && parsed.iterations! >= 100_000 && parsed.iterations! <= 5_000_000 ? parsed.iterations! : ITERATIONS;
  // Version 2 is authenticated together with its header, so changing the version, kdf or iteration count (a downgrade) fails closed.
  // A file that claims version 2 must also carry a modern iteration count; only genuine version 1 files may use the legacy path.
  if (version === VERSION && iterations < MIN_ITERATIONS_V2) throw new Error("Wrong passphrase, or the file has been changed.");
  let handle: number | null = null;
  try {
    handle = await cryptoClient.derive({ kind: "pbkdf2", secret: passphrase, salt: unb64(parsed.salt), iterations });
    return await cryptoClient.decrypt(handle, unb64(parsed.iv), unb64(parsed.data), version === VERSION ? aad(version, iterations) : null);
  } catch {
    throw new Error("Wrong passphrase, or the file has been changed.");
  } finally { if (handle !== null) await cryptoClient.drop(handle).catch(() => {}); }
}
