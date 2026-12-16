// @vitest-environment node
import { generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const dir = mkdtempSync(path.join(tmpdir(), "ob-google-"));
Object.assign(process.env, {
  OVERBILL_DATA_DIR: dir, OVERBILL_SERVER_AUTH: "1", OVERBILL_AUTH_SECRET: randomBytes(48).toString("base64"),
  OVERBILL_BREACH_CHECK: "0", NEXT_PUBLIC_GOOGLE_CLIENT_ID: "client-1",
});
for (const k of ["OVERBILL_SETUP_CODE", "OVERBILL_PUBLIC_URL", "OVERBILL_TRUST_PROXY", "OVERBILL_TURNSTILE_SECRET"]) delete process.env[k];

// A local signing key standing in for Google's.
const google = generateKeyPairSync("rsa", { modulusLength: 2048 }), stranger = generateKeyPairSync("rsa", { modulusLength: 2048 });
type Route = { POST: (r: NextRequest, c: { params: Promise<{ action: string }> }) => Promise<Response> };
let auth: Route, oidc: Route;
beforeAll(async () => {
  vi.stubGlobal("fetch", async () => Response.json({ keys: [{ ...google.publicKey.export({ format: "jwk" }), kid: "k1" }] }));
  auth = await import("@/app/api/auth/[action]/route");
  oidc = await import("@/app/api/auth/google/[action]/route");
});
afterAll(() => { vi.unstubAllGlobals(); rmSync(dir, { recursive: true, force: true }); });

const H = { host: "localhost:3000", origin: "http://localhost:3000", "content-type": "application/json", "x-overbill-csrf": "1", "user-agent": "vitest" };
async function call(route: Route, action: string, body: unknown, cookie = "") {
  const res = await route.POST(new NextRequest(`http://localhost:3000/api/auth/${action}`, { method: "POST", headers: { ...H, ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) }), { params: Promise.resolve({ action }) });
  const set = res.headers.get("set-cookie") ?? "";
  const pick = (name: string) => { const v = new RegExp(`(?:^|, )${name}=([^;,]+)`).exec(set)?.[1]; return v ? `${name}=${v}` : ""; };
  return { status: res.status, json: await res.json() as Record<string, unknown>, session: pick("ob_session"), oidc: pick("ob_oidc") };
}

const EMAIL = "ada@example.com", PW = "correct horse purple stapler";
function idToken(nonce: unknown, over: Record<string, unknown> = {}, key: KeyObject = google.privateKey, alg = "RS256") {
  const now = Math.floor(Date.now() / 1000), enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const body = `${enc({ alg, kid: "k1" })}.${enc({ iss: "https://accounts.google.com", aud: "client-1", sub: "g-123", email: EMAIL, iat: now, exp: now + 300, nonce, ...over })}`;
  return `${body}.${alg === "none" ? "x" : sign("RSA-SHA256", Buffer.from(body), key).toString("base64url")}`;
}
const linkNonce = async (cookie: string) => (await call(oidc, "nonce", { purpose: "link" }, cookie)).json.nonce;
async function googleSignIn(over: Record<string, unknown> = {}) {
  const n = await call(oidc, "nonce", { purpose: "login" });
  return call(oidc, "login", { idToken: idToken(n.json.nonce, over) }, n.oidc);
}

describe("Google sign-in and account recovery", { timeout: 120_000 }, () => {
  it("links only from a proven session, and matches issuer and subject, never email", async () => {
    let cookie = (await call(auth, "signup", { name: "Ada Lovelace", email: EMAIL, password: PW })).session;
    expect((await call(oidc, "link", { idToken: idToken("n") })).status).toBe(401);
    expect((await googleSignIn()).status).toBe(401); // same email, never linked
    for (const bad of [{ aud: "someone-else" }, { iss: "https://evil.example" }, { exp: 1 }, { azp: "someone-else" }]) expect((await call(oidc, "link", { idToken: idToken(await linkNonce(cookie), bad) }, cookie)).status).toBe(401);
    expect((await call(oidc, "link", { idToken: idToken(await linkNonce(cookie), {}, stranger.privateKey) }, cookie)).status).toBe(401);
    expect((await call(oidc, "link", { idToken: idToken(await linkNonce(cookie), {}, google.privateKey, "none") }, cookie)).status).toBe(401);
    expect((await call(oidc, "link", { idToken: idToken("never issued") }, cookie)).status).toBe(401);
    const linked = await call(oidc, "link", { idToken: idToken(await linkNonce(cookie)) }, cookie);
    expect(linked.status).toBe(200);
    expect((await call(oidc, "list", {}, cookie)).status).toBe(401); // the old session ended when the link was made
    cookie = linked.session;
    expect((await googleSignIn()).json.stage).toBe("full");
    expect((await googleSignIn({ sub: "g-999" })).status).toBe(401);
    cookie = (await call(auth, "login", { email: EMAIL, password: PW })).session;
    expect((await call(oidc, "unlink", { issuer: "https://accounts.google.com", subject: "g-999" }, cookie)).status).toBe(404);
    expect((await call(oidc, "unlink", { issuer: "https://accounts.google.com", subject: "g-123" }, cookie)).status).toBe(200);
    expect((await googleSignIn()).status).toBe(401);
  });

  it("gives the server's owner a one-time way back in that ends every session", async () => {
    const { recoverAccount } = await import("./recover");
    const cookie = (await call(auth, "login", { email: EMAIL, password: PW })).session;
    expect(recoverAccount("nobody@example.com", true)).toBeNull();
    const token = /#reset=([\w-]+)$/.exec(recoverAccount(EMAIL, true)!)![1];
    expect((await call(auth, "logout-all", {}, cookie)).status).toBe(401);
    const next = { token, next: "velvet anchor mosaic lantern" };
    expect((await call(auth, "forgot-confirm", next)).status).toBe(200);
    expect((await call(auth, "forgot-confirm", next)).status).toBe(400); // once only
  });
});
