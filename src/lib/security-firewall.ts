import { isMedicalText } from "./extraction/medical-text";

/**
 * Runtime network egress firewall. Overbill's data never needs to leave the page except to: its own origin, Ollama on this
 * computer (never for medical data), and Google sign-in while the user is actively signing in. Anything else, such as a
 * compromised dependency or injected script calling `fetch("https://evil.com")`, is refused and recorded.
 * `fetch`, `XMLHttpRequest.prototype.open` and `navigator.sendBeacon` are replaced with frozen, non-writable, non-configurable
 * guards, so later script cannot swap the originals back in. (Workers and `<img>`/`<script>` loads are not intercepted here;
 * the Content-Security-Policy `connect-src`/`img-src` rules cover those.)
 */
export const EGRESS_BLOCKED = "SECURITY_EGRESS_BLOCKED";
const OLLAMA = new Set(["http://localhost:11434", "http://127.0.0.1:11434"]);
const GOOGLE = "https://accounts.google.com";

let medicalLock = false;
let googleUntil = 0;
export type SecurityEvent = { at: number; kind: "egress_blocked"; target: string; reason: string };
const events: SecurityEvent[] = [];
export const securityEvents = (): readonly SecurityEvent[] => events;

/** While a medical bill is open or being processed, nothing may be sent to any model, local or not. */
export const setMedicalEgressLock = (on: boolean) => { medicalLock = on; };
/** Called from the Sign in with Google click only: opens a short window in which accounts.google.com is reachable. */
export const allowGoogleSignIn = (ms = 120_000) => { googleUntil = Date.now() + ms; };
export const closeGoogleSignIn = () => { googleUntil = 0; };

export interface EgressContext { origin: string; now?: number }

/** Returns null if the request may go out, or the reason it must not. Only the target's origin is ever reported, never its path or body. */
export function egressVerdict(rawUrl: string, body: unknown, ctx: EgressContext): string | null {
  let u: URL;
  try { u = new URL(rawUrl, ctx.origin + "/"); } catch { return "unparseable address"; }
  if (u.origin === ctx.origin) return null;
  if (OLLAMA.has(u.origin) && !u.username && !u.password) {
    if (medicalLock) return "medical data may never leave the app";
    if (typeof body === "string" && isMedicalText(body)) return "medical text may never be sent to a model";
    // A body the guard cannot read as text (a stream, Blob or buffer) could hold a medical bill, so it is not sent to a model.
    if (body !== undefined && body !== null && typeof body !== "string") return "request body cannot be inspected for medical data";
    return null;
  }
  if (u.origin === GOOGLE && (ctx.now ?? Date.now()) < googleUntil) return null;
  return "destination is not on the allowlist";
}

function block(target: string, reason: string): never {
  let origin = "invalid";
  try { origin = new URL(target, "http://x/").origin; } catch { /* keep "invalid" */ }
  const ev: SecurityEvent = { at: Date.now(), kind: "egress_blocked", target: origin, reason };
  events.push(ev); if (events.length > 100) events.shift();
  try { globalThis.dispatchEvent?.(new CustomEvent("overbill:security-event", { detail: ev })); } catch { /* no DOM */ }
  console.warn(`${EGRESS_BLOCKED}: ${origin} (${reason})`);
  throw new Error(`${EGRESS_BLOCKED}: ${origin} (${reason})`);
}

interface Root {
  fetch?: typeof fetch; XMLHttpRequest?: { prototype: { open: (...a: never[]) => unknown; send?: (...a: never[]) => unknown } };
  navigator?: { sendBeacon?: (url: string | URL, data?: BodyInit | null) => boolean };
  location?: { origin: string };
}

const lock = (obj: object, key: string, value: unknown) => Object.defineProperty(obj, key, { value: Object.freeze(value), writable: false, configurable: false, enumerable: true });

/** Installs the guards once. Safe to call again: a second call changes nothing. */
export function installEgressFirewall(root: Root = globalThis as unknown as Root): boolean {
  const flag = Symbol.for("overbill.egress");
  const r = root as Root & { [k: symbol]: unknown };
  if (r[flag]) return false;
  const origin = () => root.location?.origin ?? "http://localhost";
  const ctx = (): EgressContext => ({ origin: origin() });

  if (typeof root.fetch === "function") {
    const real = root.fetch.bind(root);
    lock(root, "fetch", async function guardedFetch(input: RequestInfo | URL, init?: RequestInit) {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : (input as Request).url;
      // The body that will really be sent: an explicit one wins, otherwise a Request carries its own (read from a clone, never consumed).
      let body: unknown = init?.body;
      if ((body === undefined || body === null) && typeof Request !== "undefined" && input instanceof Request && input.body) {
        try { body = await input.clone().text(); } catch { body = input.body; }
      }
      const why = egressVerdict(url, body, ctx());
      if (why) block(url, why);
      return real(input, init);
    });
  }
  const proto = root.XMLHttpRequest?.prototype;
  if (proto && typeof proto.open === "function") {
    const real = proto.open;
    // Each request remembers where it is going, so the policy is checked again at `send`, with the real payload and the lock state of that moment.
    const targets = new WeakMap<object, string>();
    lock(proto, "open", function guardedOpen(this: unknown, method: string, url: string | URL, ...rest: never[]) {
      const why = egressVerdict(String(url), undefined, ctx());
      if (why) block(String(url), why);
      if (this && typeof this === "object") targets.set(this, String(url));
      return (real as (...a: unknown[]) => unknown).call(this, method, url, ...rest);
    });
    const realSend = proto.send;
    if (typeof realSend === "function") {
      lock(proto, "send", function guardedSend(this: unknown, body?: unknown) {
        const url = this && typeof this === "object" ? targets.get(this) : undefined;
        if (url !== undefined) { const why = egressVerdict(url, body, ctx()); if (why) block(url, why); }
        return (realSend as (...a: unknown[]) => unknown).call(this, body);
      });
    }
  }
  const nav = root.navigator;
  if (nav && typeof nav.sendBeacon === "function") {
    const real = nav.sendBeacon.bind(nav);
    const target = Object.getPrototypeOf(nav) && Object.prototype.hasOwnProperty.call(Object.getPrototypeOf(nav), "sendBeacon") ? Object.getPrototypeOf(nav) : nav;
    lock(target, "sendBeacon", function guardedBeacon(url: string | URL, data?: BodyInit | null) {
      const why = egressVerdict(String(url), data, ctx());
      if (why) block(String(url), why);
      return real(url, data);
    });
  }
  Object.defineProperty(r, flag, { value: true });
  return true;
}
