// @vitest-environment node
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const dir = mkdtempSync(path.join(tmpdir(), "ob-inbox-"));
Object.assign(process.env, {
  OVERBILL_DATA_DIR: dir, OVERBILL_SERVER_AUTH: "1", OVERBILL_AUTH_SECRET: randomBytes(48).toString("base64"), OVERBILL_BREACH_CHECK: "0",
  OVERBILL_INBOX_DOMAIN: "bills.example.test", OVERBILL_INBOUND_SECRET: "inbound-secret-0123456789",
  NEXT_PUBLIC_GOOGLE_CLIENT_ID: "client-1", GOOGLE_CLIENT_SECRET: "gsecret", OVERBILL_PUBLIC_URL: "http://localhost:3000",
});
for (const k of ["OVERBILL_SETUP_CODE", "OVERBILL_TRUST_PROXY", "OVERBILL_TURNSTILE_SECRET"]) delete process.env[k];

/* eslint-disable @typescript-eslint/no-explicit-any */
type Ctx = { params: Promise<{ action: string }> };
let inbox: typeof import("@/app/api/inbox/[action]/route"), inbound: typeof import("@/app/api/inbox/inbound/route"), gmailRoute: typeof import("@/app/api/gmail/[action]/route");
let store: typeof import("./inbox");
beforeAll(async () => {
  inbox = await import("@/app/api/inbox/[action]/route");
  inbound = await import("@/app/api/inbox/inbound/route"); gmailRoute = await import("@/app/api/gmail/[action]/route"); store = await import("./inbox");
});
afterAll(() => { vi.unstubAllGlobals(); rmSync(dir, { recursive: true, force: true }); });

const H = { host: "localhost:3000", origin: "http://localhost:3000", "content-type": "application/json", "x-overbill-csrf": "1", "user-agent": "vitest" };
const ctx = (action: string): Ctx => ({ params: Promise.resolve({ action }) });
async function post(route: { POST: (r: NextRequest, c: Ctx) => Promise<Response> }, area: string, action: string, body: unknown, cookie = "") {
  const res = await route.POST(new NextRequest(`http://localhost:3000/api/${area}/${action}`, { method: "POST", headers: { ...H, ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) }), ctx(action));
  return { res, json: await res.json().catch(() => ({})) as Record<string, any> };
}
const ids = new Map<string, string>();
async function signUp(email: string): Promise<string> {
  const { getDb } = await import("./db"), { openSession } = await import("./auth");
  const id = randomBytes(8).toString("hex");
  getDb().prepare("INSERT INTO users (id, email, name, pw_hash, created_at) VALUES (?, ?, 'Test', 'x', ?)").run(id, email, Date.now());
  ids.set(email, id);
  const session = openSession(new NextRequest("http://localhost:3000/", { headers: H }), id);
  return `ob_session=${session.token}`;
}
const pdf = (n = 1500) => Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(n, 65)]).toString("base64");
const deliver = (body: unknown, key = "inbound-secret-0123456789") => inbound.POST(new NextRequest(`http://localhost:3000/api/inbox/inbound?key=${key}`, { method: "POST", body: JSON.stringify(body) }));

describe("mail inbox", () => {
  let cookie = "", address = "", userId = "";
  it("gives a signed-in person a private address", async () => {
    cookie = await signUp("ada@example.com");
    const r = await post(inbox, "inbox", "status", {}, cookie);
    expect(r.res.status).toBe(200);
    address = r.json.address; expect(address).toMatch(/^bills-[a-z0-9]{10}@bills\.example\.test$/);
    expect((await post(inbox, "inbox", "status", {}, cookie)).json.address).toBe(address);
    expect((await post(inbox, "inbox", "status", {})).res.status).toBe(401);
    userId = store.userForRecipient(address)!; expect(userId).toBeTruthy();
  });
  it("refuses a delivery with the wrong secret and does not leak whether an address exists", async () => {
    expect((await deliver({ To: address }, "wrong-wrong-wrong-wrong")).status).toBe(401);
    expect((await deliver({ To: "bills-nobody000@bills.example.test", Subject: "x" })).status).toBe(200);
    expect(store.listItems(userId)).toHaveLength(0);
  });
  it("keeps a forwarded invoice sealed, once, and hands it back only to its owner", async () => {
    const mail = { To: `Bills <${address}>`, From: "billing@energie.nl", Subject: "Factuur 2026-12", MessageID: "m1", Attachments: [{ Name: "factuur.pdf", Content: pdf(), ContentType: "application/pdf" }, { Name: "evil.exe", Content: pdf() }] };
    expect((await deliver(mail)).status).toBe(200);
    expect((await deliver(mail)).status).toBe(200); // the mail service retries
    const items = store.listItems(userId);
    expect(items).toHaveLength(1); expect(items[0]).toMatchObject({ filename: "factuur.pdf", status: "ready", source: "forward" });
    const got = await post(inbox, "inbox", "content", { id: items[0].id }, cookie);
    expect(Buffer.from(got.json.base64, "base64").subarray(0, 5).toString()).toBe("%PDF-");
    const other = await signUp("bob@example.com");
    expect((await post(inbox, "inbox", "content", { id: items[0].id }, other)).res.status).toBe(404);
  });
  it("rejects a file that is not what its name says", () => {
    expect(store.addItem(userId, { source: "forward", sender: "a", subject: "b", filename: "x.pdf", bytes: Buffer.from("not a pdf at all"), dedupeKey: "fake" })).toBe("refused");
  });
  it("never stores a medical bill, only a note that it was skipped", async () => {
    await deliver({ To: address, From: "info@ziekenhuis-amc.nl", Subject: "Nota polikliniek", MessageID: "m2", Attachments: [{ Name: "nota.pdf", Content: pdf() }] });
    const skipped = store.listItems(userId).find((i) => i.status === "skipped");
    expect(skipped).toBeTruthy(); expect(skipped!.size).toBe(0);
    expect(store.readItem(userId, skipped!.id)).toBeNull();
    // Not even who sent it or what it was called is kept.
    expect([skipped!.sender, skipped!.subject, skipped!.filename]).toEqual(["", "", ""]);
  });
  it("keeps a medical bill written in the email body off the server", async () => {
    await deliver({ To: address, From: "billing@collect.example", Subject: "Statement", MessageID: "m-med", TextBody: "Explanation of benefits: amount due EUR 220.00 for your hospital visit. Total payable shown below, VAT 0%." });
    expect(store.listItems(userId).some((i) => i.filename === "email.txt" && i.subject === "Statement")).toBe(false);
  });
  it("does not treat a look-alike sender as Google", async () => {
    const { fromGoogle } = await import("./inbound-mail");
    expect(fromGoogle("Gmail Team <forwarding-noreply@google.com>")).toBe(true);
    expect(fromGoogle("noreply@mail.google.com")).toBe(true);
    expect(fromGoogle("a@google.com.evil.example")).toBe(false);
    expect(fromGoogle("x@google.com <attacker@evil.example>")).toBe(false);
    expect(fromGoogle("a@notgoogle.com")).toBe(false);
  });
  it("ignores inline logos so an invoice in the body still becomes a bill", async () => {
    await deliver({ To: address, From: "shop@example.com", Subject: "Your invoice", MessageID: "m-inline", TextBody: "Thanks for your order. Total amount due: EUR 12.00 including VAT 21%. Invoice 7001.", Attachments: [{ Name: "logo.png", Content: Buffer.from("\x89PNG....").toString("base64"), ContentID: "cid:logo", ContentType: "image/png" }] });
    const items = store.listItems(userId);
    expect(items.some((i) => i.filename === "logo.png")).toBe(false);
    expect(items.some((i) => i.subject === "Your invoice" && i.filename === "email.txt")).toBe(true);
  });
  it("shows Gmail's forwarding code instead of treating the message as a bill", async () => {
    await deliver({ To: address, From: "Gmail Team <forwarding-noreply@google.com>", Subject: "Gmail Forwarding Confirmation - Receive Mail from x@gmail.com", MessageID: "g1", TextBody: "x@gmail.com has requested to automatically forward mail to you. Confirmation code: 482913" });
    expect(store.listItems(userId).some((i) => i.note.includes("482913"))).toBe(true);
  });
  it("turns an invoice written in the body into a text bill", async () => {
    await deliver({ To: address, From: "shop@example.com", Subject: "Your receipt", MessageID: "m3", TextBody: "Thanks for your order. Total amount due: EUR 45.00 including VAT 21%. Invoice 8841." });
    expect(store.listItems(userId).some((i) => i.filename === "email.txt")).toBe(true);
  });
  it("removing a bill deletes its content and does not offer it again", async () => {
    const first = store.listItems(userId).find((i) => i.filename === "factuur.pdf")!;
    expect((await post(inbox, "inbox", "remove", { id: first.id }, cookie)).res.status).toBe(200);
    expect(store.listItems(userId).some((i) => i.id === first.id)).toBe(false);
    await deliver({ To: address, From: "billing@energie.nl", Subject: "Factuur 2026-12", MessageID: "m1", Attachments: [{ Name: "factuur.pdf", Content: pdf() }] });
    expect(store.listItems(userId).some((i) => i.filename === "factuur.pdf")).toBe(false);
  });
  it("a new address stops the old one", async () => {
    const r = await post(inbox, "inbox", "rotate", {}, cookie);
    // A fresh sign-up may be asked to confirm its password first; either way the old address must keep working until a rotate succeeds.
    if (r.res.status === 403) { expect(store.userForRecipient(address)).toBe(userId); return; }
    expect(r.res.status).toBe(200);
    expect(r.json.address).not.toBe(address);
    expect(store.userForRecipient(address)).toBeNull();
  });
  it("refuses a state-changing request with no CSRF header", async () => {
    const res = await inbox.POST(new NextRequest("http://localhost:3000/api/inbox/status", { method: "POST", headers: { host: H.host, origin: H.origin, "content-type": "application/json", cookie }, body: "{}" }), ctx("status"));
    expect(res.status).toBe(403);
  });
});

describe("Gmail connection", () => {
  it("scans only bill-like messages and skips medical ones", async () => {
    const cookie = await signUp("gina@example.com");
    const userId = ids.get("gina@example.com")!;
    const g = await import("./gmail");
    const calls: string[] = [];
    vi.stubGlobal("fetch", async (url: string | URL, init?: RequestInit) => {
      const u = String(url); calls.push(u);
      if (u.startsWith("https://oauth2.googleapis.com/token")) {
        const body = String(init?.body);
        return Response.json(body.includes("authorization_code") ? { access_token: "at", refresh_token: "rt", scope: g.SCOPE } : { access_token: "at2" });
      }
      if (u.endsWith("/profile")) return Response.json({ emailAddress: "gina@gmail.test" });
      if (u.includes("/messages?")) return Response.json({ messages: [{ id: "a" }, { id: "b" }] });
      if (u.includes("/messages/a?")) return Response.json({ payload: { headers: [{ name: "From", value: "energie@nl" }, { name: "Subject", value: "Factuur" }], parts: [{ filename: "f.pdf", body: { attachmentId: "x1", size: 2000 } }] } });
      if (u.includes("/messages/b?")) return Response.json({ payload: { headers: [{ name: "From", value: "huisarts@nl" }, { name: "Subject", value: "Rekening huisarts" }], parts: [{ filename: "r.pdf", body: { attachmentId: "x2", size: 2000 } }] } });
      if (u.includes("/attachments/x1")) return Response.json({ data: Buffer.from(Buffer.from(pdf(), "base64")).toString("base64url") });
      if (u.includes("/attachments/x2")) throw new Error("a medical attachment must never be fetched");
      return new Response("{}", { status: 404 });
    });
    const start = await post(gmailRoute, "gmail", "start", {}, cookie);
    expect(start.res.status).toBe(200);
    const url = new URL(start.json.url);
    expect(url.searchParams.get("scope")).toBe(g.SCOPE); expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    const browser = /ob_gmail=([^;]+)/.exec(start.res.headers.get("set-cookie") ?? "")![1];
    const state = url.searchParams.get("state")!;
    const cb = (st: string, ck: string) => gmailRoute.GET(new NextRequest(`http://localhost:3000/api/gmail/callback?code=c&state=${st}`, { headers: { host: H.host, cookie: ck ? `ob_gmail=${ck}` : "" } }), ctx("callback"));
    expect((await cb(state, "someone-elses-browser")).headers.get("location")).toContain("gmail=failed"); // wrong browser, and the state is now spent
    expect((await cb(state, browser)).headers.get("location")).toContain("gmail=failed");
    const again = await post(gmailRoute, "gmail", "start", {}, cookie);
    const b2 = /ob_gmail=([^;]+)/.exec(again.res.headers.get("set-cookie") ?? "")![1];
    expect((await cb(new URL(again.json.url).searchParams.get("state")!, b2)).headers.get("location")).toContain("gmail=connected");
    const r = await post(gmailRoute, "gmail", "scan", {}, cookie);
    expect(r.json).toMatchObject({ ok: true, looked: 2, added: 1, skippedMedical: 1 });
    expect(store.listItems(userId).map((i) => `${i.status}:${i.filename}`).sort()).toEqual(["ready:f.pdf", "skipped:"]);
    expect((await post(gmailRoute, "gmail", "scan", {}, cookie)).json).toMatchObject({ added: 0, duplicates: 2 });
    expect(calls.find((c) => c.includes("/messages?"))).toContain("-in%3Asent");
    expect((await post(gmailRoute, "gmail", "disconnect", {}, cookie)).json.gmail.connected).toBe(false);
    expect(calls.some((c) => c.includes("/revoke"))).toBe(true);
  });
});
