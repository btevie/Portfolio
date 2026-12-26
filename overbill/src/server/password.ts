import { argon2, randomBytes, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { MAX_PASSWORD, MIN_PASSWORD } from "./schemas";
import { keyed, previousKeyed } from "./secrets";

export { MAX_PASSWORD, MIN_PASSWORD };
/** Too many checks are already waiting. The caller answers "try again" instead of queueing without end. */
export class Busy extends Error { override name = "Busy"; }

const argon2Raw = promisify(argon2) as (alg: string, p: object) => Promise<Buffer>;

/** Each check holds 64 MiB, so only a few run at once and the rest wait: a flood of sign-ins cannot exhaust memory. */
const AT_ONCE = 4, MAX_WAITING = 64;
let running = 0;
const waiting: (() => void)[] = [];
async function argon2Async(alg: string, p: object, admitted = false): Promise<Buffer> {
  if (!admitted && running >= AT_ONCE && waiting.length >= MAX_WAITING) throw new Busy();
  if (running >= AT_ONCE) await new Promise<void>((go) => waiting.push(go));
  else running++;
  try { return await argon2Raw(alg, p); } finally { const next = waiting.shift(); if (next) next(); else running--; }
}

/** Argon2id, 64 MiB, 3 passes (OWASP's guidance). The password is first run through a keyed hash, so a stolen database alone cannot be attacked offline. */
const PARAMS = { memory: 65_536, passes: 3, parallelism: 1, tagLength: 32 };
const prehash = (pw: string) => Buffer.from(keyed("password", pw.normalize("NFKC")));
const oldPrehash = (pw: string) => { const h = previousKeyed("password", pw.normalize("NFKC")); return h === null ? null : Buffer.from(h); };

export async function hashPassword(pw: string): Promise<string> {
  const nonce = randomBytes(16);
  const tag = await argon2Async("argon2id", { message: prehash(pw), nonce, ...PARAMS });
  return `$argon2id$m=${PARAMS.memory},t=${PARAMS.passes},p=${PARAMS.parallelism}$${nonce.toString("base64url")}$${tag.toString("base64url")}`;
}

export const verifyPassword = async (pw: string, stored: string): Promise<boolean> => (await checkPassword(pw, stored)) !== null;

/** Which secret the stored hash matches: "previous" means it should be hashed again. Null when the password is wrong. */
export async function checkPassword(pw: string, stored: string): Promise<"current" | "previous" | null> {
  const m = /^\$argon2id\$m=(\d+),t=(\d+),p=(\d+)\$([\w-]+)\$([\w-]+)$/.exec(stored);
  if (!m) return null;
  const [memory, passes, parallelism] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (memory > 262_144 || passes > 10 || parallelism > 4) return null; // a tampered row must not be able to exhaust the server
  const expected = Buffer.from(m[5], "base64url");
  const matches = async (message: Buffer, admitted = false) => {
    const tag = await argon2Async("argon2id", { message, nonce: Buffer.from(m[4], "base64url"), memory, passes, parallelism, tagLength: expected.length }, admitted);
    return tag.length === expected.length && timingSafeEqual(tag, expected);
  };
  if (await matches(prehash(pw))) return "current";
  const old = oldPrehash(pw);
  // Already admitted above: Busy here would be a refunded guess that had in fact been checked against the current secret.
  return old && (await matches(old, true)) ? "previous" : null;
}

let dummy: Promise<string> | null = null;
/** A real hash of a random value. Unknown emails are checked against it, so a missing account takes as long as a wrong password. */
export const dummyHash = () => (dummy ??= hashPassword(randomBytes(24).toString("base64")).catch((err: unknown) => { dummy = null; throw err; }));

const COMMON = new Set(["password", "passw0rd", "123456789012", "qwertyuiopas", "letmeinletmein", "iloveyouiloveyou", "administrator", "welcomewelcome", "changemechangeme", "overbilloverbill", "correcthorsebatterystaple", "passwordpassword", "123123123123", "111111111111", "abcdefghijkl", "1234567890123"]);

/** Returns a reason to refuse the password, or null. Long beats complex, so the rules are length, variety and not-obvious. */
export function passwordProblem(raw: string, email: string, name: string): string | null {
  const pw = raw.normalize("NFKC"), length = [...pw].length;
  if (length < MIN_PASSWORD) return `Use a password of at least ${MIN_PASSWORD} characters.`;
  if (length > MAX_PASSWORD) return `Use a password of at most ${MAX_PASSWORD} characters.`;
  if (new Set(pw).size < 6) return "That password repeats the same few characters. Use a longer phrase of unrelated words.";
  const flat = pw.toLowerCase().replace(/[^a-z0-9]/g, "");
  if ([...COMMON].some((c) => flat.startsWith(c) || flat === c)) return "That password is too easy to guess.";
  const local = email.split("@")[0]?.toLowerCase().replace(/[^a-z0-9]/g, "") ?? "";
  if (local.length >= 4 && flat.includes(local)) return "The password must not contain your email name.";
  const first = name.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (first.length >= 4 && flat.includes(first)) return "The password must not contain your name.";
  return null;
}
