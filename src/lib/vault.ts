import { safeJsonParse } from "./safe-json";
/**
 * Passphrase-protected backup files. The key is derived from the passphrase with PBKDF2 and the data is sealed with
 * AES-GCM, all inside the browser. There is no recovery: a forgotten passphrase means the backup cannot be opened.
 */
const ITERATIONS = 600_000;
const MAGIC = "overbill-encrypted-backup";

const b64 = (b: Uint8Array) => { let s = ""; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); };
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** The key is derived non-extractable: even script running in the page cannot read the raw key back out with `exportKey`. */
export async function deriveBackupKey(passphrase: string, salt: Uint8Array, iterations: number) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(passphrase), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", salt: salt as BufferSource, iterations, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

export const MIN_PASSPHRASE = 12;
const VERSION = 2;
const MIN_ITERATIONS_V2 = 600_000;
const aad = (version: number, iterations: number) => new TextEncoder().encode(`${MAGIC}|v${version}|PBKDF2-SHA256|AES-256-GCM|${iterations}`);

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
  const salt = crypto.getRandomValues(new Uint8Array(16)); // 128-bit, fresh per backup
  const iv = crypto.getRandomValues(new Uint8Array(12)); // 96-bit, fresh per encryption
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aad(VERSION, ITERATIONS) as BufferSource }, await deriveBackupKey(passphrase, salt, ITERATIONS), new TextEncoder().encode(json)));
  return JSON.stringify({ format: MAGIC, version: VERSION, kdf: "PBKDF2-SHA256", iterations: ITERATIONS, salt: b64(salt), iv: b64(iv), data: b64(sealed) });
}

/** Returns the original JSON, or throws a message safe to show the user. */
export async function decryptBackup(file: string, passphrase: string): Promise<string> {
  let parsed: { format?: string; version?: number; iterations?: number; salt?: string; iv?: string; data?: string };
  try { parsed = safeJsonParse(file) as typeof parsed; } catch { throw new Error("This isn't an Overbill encrypted backup."); }
  if (parsed.format !== MAGIC || !parsed.salt || !parsed.iv || !parsed.data) throw new Error("This isn't an Overbill encrypted backup.");
  // As in earlier versions: a missing or out-of-range count means the default, and a huge count in a hostile file is never honoured.
  const version = parsed.version ?? 1;
  if (version !== 1 && version !== VERSION) throw new Error("This backup was made by a newer version of Overbill.");
  const iterations = Number.isInteger(parsed.iterations) && parsed.iterations! >= 100_000 && parsed.iterations! <= 5_000_000 ? parsed.iterations! : ITERATIONS;
  // Version 2 is authenticated together with its header, so changing the version, kdf or iteration count (a downgrade) fails closed.
  // A file that claims version 2 must also carry a modern iteration count; only genuine version 1 files may use the legacy path.
  if (version === VERSION && iterations < MIN_ITERATIONS_V2) throw new Error("Wrong passphrase, or the file has been changed.");
  try {
    const params: AesGcmParams = version === VERSION ? { name: "AES-GCM", iv: unb64(parsed.iv) as BufferSource, additionalData: aad(version, iterations) as BufferSource } : { name: "AES-GCM", iv: unb64(parsed.iv) as BufferSource };
    const plain = await crypto.subtle.decrypt(params, await deriveBackupKey(passphrase, unb64(parsed.salt), iterations), unb64(parsed.data) as BufferSource);
    return new TextDecoder().decode(plain);
  } catch {
    throw new Error("Wrong passphrase, or the file has been changed.");
  }
}
