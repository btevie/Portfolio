// @vitest-environment node
import { generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const dir = mkdtempSync(path.join(tmpdir(), "ob-r2-"));
Object.assign(process.env, {
  OVERBILL_DATA_DIR: dir, OVERBILL_SERVER_AUTH: "1", OVERBILL_AUTH_SECRET: "x".repeat(40), OVERBILL_BREACH_CHECK: "0",
  OVERBILL_ALLOW_SIGNUP: "1", OVERBILL_MAIL_WEBHOOK: "https://mail.test/send", OVERBILL_PUBLIC_URL: "https://bills.test", OVERBILL_OIDC_CLIENT_ID: "client-1",
});
delete process.env.OVERBILL_TRUST_PROXY;

// Test fixtures for the two outside services: a local signing key standing in for Google's, and a mail inbox.
const google = generateKeyPairSync("rsa", { modulusLength: 2048 }), stranger = generateKeyPairSync("rsa", { modulusLength: 2048 });
const mails: { to: string; text: string }[] = [];

type Route = typeof import("@/app/api/auth/[action]/route");
let route: Route;
beforeAll(async () => {
  vi.stubGlobal("fetch", async (url: string, init?: { body?: string }) => {
    if (url.startsWith("https://mail.test")) { mails.push(JSON.parse(init!.body!)); return new Response("ok"); }
    return Response.json({ keys: [{ ...google.publicKey.export({ format: "jwk" }), kid: "k1" }] });
  });
  route = await import("@/app/api/auth/[action]/route");
});
afterEach(() => vi.useRealTimers());
afterAll(() => { vi.unstubAllGlobals(); rmSync(dir, { recursive: true, force: true }); });

const H = { host: "localhost:3000", origin: "http://localhost:3000", "content-type": "application/json", "x-overbill-csrf": "1", "user-agent": "vitest" };
async function post(action: string, body: unknown, cookie = "") {
  const res = await route.POST(new NextRequest(`http://localhost:3000/api/auth/${action}`, { method: "POST", headers: { ...H, ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) }), { params: Promise.resolve({ action }) });
  const set = res.headers.get("set-cookie") ?? "";
  const pick = (name: string) => { const v = new RegExp(`${name}=([^;,]+)`).exec(set)?.[1]; return v ? `${name}=${v}` : ""; };
  return { status: res.status, headers: res.headers, json: await res.json() as Record<string, unknown>, cookie: pick("ob_session"), device: pick("ob_device"), oidc: pick("ob_oidc") };
}
const stageOf = async (cookie: string) => (await (await route.GET(new NextRequest("http://localhost:3000/api/auth/session", { headers: { ...H, cookie } }), { params: Promise.resolve({ action: "session" }) })).json() as { stage: string }).stage;
const later = (ms: number) => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(Date.now() + ms); };

const EMAIL = "ada@example.com", PW = "correct horse purple stapler", PW2 = "velvet anchor mosaic lantern";
const BOB = "bob@example.com", BOB_PW = "quiet harbor orbit thimble";
const signIn = async (email = EMAIL, password = PW) => (await post("login", { email, password })).cookie;

function idToken(nonce: unknown, over: Record<string, unknown> = {}, key: KeyObject = google.privateKey, alg = "RS256") {
  const now = Math.floor(Date.now() / 1000), enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const body = `${enc({ alg, kid: "k1" })}.${enc({ iss: "https://accounts.google.com", aud: "client-1", sub: "g-123", email: EMAIL, iat: now, exp: now + 300, nonce, ...over })}`;
  return `${body}.${alg === "none" ? "x" : sign("RSA-SHA256", Buffer.from(body), key).toString("base64url")}`;
}
const linkNonce = async (cookie: string) => (await post("oidc-nonce", { purpose: "link" }, cookie)).json.nonce;
async function oidcSignIn(over: Record<string, unknown> = {}) {
  const n = await post("oidc-nonce", { purpose: "login" });
  return post("oidc-login", { idToken: idToken(n.json.nonce, over) }, n.oidc);
}

describe("round 2", { timeout: 60_000 }, () => {
  it("refuses a password over the limit instead of cutting it, and takes long Unicode passphrases", async () => {
    const tooLong = "é long passphrase ".repeat(8).slice(0, 129);
    const r = await post("signup", { name: "Ada Lovelace", email: EMAIL, password: tooLong });
    expect([r.status, r.json.error]).toEqual([400, "Use a password of at most 128 characters."]);
    expect((await post("login", { email: EMAIL, password: tooLong.slice(0, 128) })).status).toBe(401); // nothing was stored
    expect((await post("login", { email: EMAIL, password: "a b ".repeat(400) })).json.error).toBe("Use a password of at most 128 characters.");
    const { passwordProblem } = await import("./password");
    expect(passwordProblem("🦉🌙 " + "ночь и сова ".repeat(2), EMAIL, "Ada")).toBeNull(); // no digit, symbol or case rules
    expect((await post("signup", { name: "Ada Lovelace", email: EMAIL, password: PW })).status).toBe(200);
  });

  it("kills the session on the server at logout, so the old cookie is worthless", async () => {
    const cookie = await signIn();
    const out = await post("logout", {}, cookie);
    expect(out.headers.get("clear-site-data")).toBe('"cache"'); // never "storage": the bills live there
    expect(await stageOf(cookie)).toBe("none");
    expect((await post("password", { current: PW, next: PW2 }, cookie)).status).toBe(401);
  });

  it("blocks sensitive actions when the proof is missing or stale, until the password is given again", async () => {
    const sensitive: [string, object][] = [["password", { current: PW, next: PW2 }], ["totp-setup", { password: PW }], ["totp-enable", { code: "000000" }], ["totp-disable", { password: PW }], ["email-change", { email: "x@example.com" }], ["email-confirm", { token: "t" }], ["oidc-link", { idToken: "a.b.c" }], ["oidc-unlink", {}]];
    for (const [action, body] of sensitive) expect([action, (await post(action, body)).status]).toEqual([action, 401]);
    const cookie = await signIn();
    later(11 * 60_000);
    for (const [action, body] of sensitive) expect([action, (await post(action, body, cookie)).json.code]).toEqual([action, "REAUTH_REQUIRED"]);
    expect((await post("reauth", { password: "wrong password entirely" }, cookie)).status).toBe(401);
    const proved = await post("reauth", { password: PW }, cookie);
    expect(proved.status).toBe(200);
    expect(await stageOf(cookie)).toBe("none"); // rotated
    expect((await post("totp-setup", { password: PW }, proved.cookie)).status).toBe(200);
  });

  it("links a Google identity only from a proven session, matched by issuer and subject", async () => {
    expect((await post("oidc-link", { idToken: idToken("n") })).status).toBe(401);
    // Same email in the token as the account, but never linked: no way in.
    expect((await oidcSignIn()).status).toBe(401);
    const cookie = await signIn(), other = await signIn();
    for (const bad of [{ aud: "someone-else" }, { iss: "https://evil.example" }, { exp: 1 }, { azp: "someone-else" }]) expect((await post("oidc-link", { idToken: idToken(await linkNonce(cookie), bad) }, cookie)).status).toBe(401);
    expect((await post("oidc-link", { idToken: idToken(await linkNonce(cookie), {}, stranger.privateKey) }, cookie)).status).toBe(401);
    expect((await post("oidc-link", { idToken: idToken(await linkNonce(cookie), {}, google.privateKey, "none") }, cookie)).status).toBe(401);
    expect((await post("oidc-link", { idToken: idToken(await linkNonce(cookie)) }, other)).status).toBe(401); // nonce of another session
    const token = idToken(await linkNonce(cookie));
    expect((await post("oidc-link", { idToken: token }, cookie)).status).toBe(200);
    expect((await post("oidc-link", { idToken: token }, cookie)).status).toBe(401); // replay
    expect((await oidcSignIn()).json.stage).toBe("full");
    expect((await oidcSignIn({ sub: "g-999" })).status).toBe(401); // right issuer and email, wrong subject

    // A second account cannot claim or remove it.
    await post("signup", { name: "Bob Stone", email: BOB, password: BOB_PW });
    await vi.waitFor(() => expect(mails.some((m) => m.to === BOB)).toBe(true));
    const confirmToken = /#confirm=([\w-]+)/.exec(mails.find((m) => m.to === BOB)!.text)![1];
    const bob = (await post("confirm", { token: confirmToken, password: BOB_PW })).cookie;
    expect((await post("oidc-link", { idToken: idToken(await linkNonce(bob)) }, bob)).status).toBe(409);
    const issuer = "https://accounts.google.com";
    expect((await post("oidc-unlink", { issuer, subject: "g-123" }, bob)).status).toBe(404);
    expect((await post("oidc-unlink", { issuer, subject: "g-999" }, cookie)).status).toBe(404);
    expect((await post("oidc-unlink", { issuer: "https://evil.example", subject: "g-123" }, cookie)).status).toBe(404);
    expect((await post("oidc-unlink", { issuer, subject: "g-123" }, cookie)).status).toBe(200);
    expect((await oidcSignIn()).status).toBe(401);
  });

  it("changes the email only after the new inbox confirms, warning the old one at once", async () => {
    const cookie = await signIn(), other = await signIn();
    mails.length = 0;
    expect((await post("email-change", { email: "ada@new.example" }, cookie)).status).toBe(200);
    await vi.waitFor(() => expect(mails.map((m) => m.to).sort()).toEqual(["ada@example.com", "ada@new.example"]));
    const token = /\n\n([\w-]{43})\n\n/.exec(mails.find((m) => m.to === "ada@new.example")!.text)![1];
    expect((await post("login", { email: "ada@new.example", password: PW })).status).toBe(401); // not yet
    const bob = await signIn(BOB, BOB_PW);
    expect((await post("email-confirm", { token }, bob)).status).toBe(400); // another account cannot use the code
    const done = await post("email-confirm", { token }, cookie);
    expect(done.status).toBe(200);
    expect([await stageOf(cookie), await stageOf(other), await stageOf(done.cookie)]).toEqual(["none", "none", "full"]);
    expect((await post("email-confirm", { token }, done.cookie)).status).toBe(400);
    expect((await post("login", { email: EMAIL, password: PW })).status).toBe(401);
    expect((await post("login", { email: "ada@new.example", password: PW })).status).toBe(200);
  });

  it("asks for the second factor again when re-proving, and after a Google sign-in", async () => {
    const { codeAt } = await import("./totp");
    const cookie = await signIn(BOB, BOB_PW);
    expect((await post("oidc-link", { idToken: idToken(await linkNonce(cookie), { sub: "g-bob" }) }, cookie)).status).toBe(200);
    const secret = (await post("totp-setup", { password: BOB_PW }, cookie)).json.secret as string;
    const step = Math.floor(Date.now() / 30_000);
    const on = await post("totp-enable", { code: codeAt(secret, step - 1) }, cookie);
    expect(await stageOf(cookie)).toBe("none"); // rotated when two-factor came on
    expect((await oidcSignIn({ sub: "g-bob" })).json.stage).toBe("mfa");
    expect((await post("reauth", { password: BOB_PW }, on.cookie)).status).toBe(401);
    expect((await post("reauth", { password: BOB_PW, code: codeAt(secret, step) }, on.cookie)).status).toBe(200);
  });

  it("slows guessing at one account for a while, without shutting the owner out", async () => {
    const guess = () => post("login", { email: "carol@example.com", password: "wrong password entirely" });
    for (let i = 0; i < 5; i++) expect((await guess()).status).toBe(401);
    expect((await guess()).status).toBe(429);
    later(31_000);
    expect((await guess()).status).toBe(401);
    later(6 * 60_000); // the delay is capped at five minutes
    expect((await guess()).status).toBe(401);
  });
});
