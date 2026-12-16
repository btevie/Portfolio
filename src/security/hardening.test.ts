import { afterEach, describe, expect, it, vi } from "vitest";
import { afterFailure, delaySeconds, limiter, LOCKOUT_S, waitFor, type FailRecord } from "./backoff";
import { panic, type PanicDeps } from "./panic";
import { foldConfusables, imitatesLatin, inspectText, mixedScriptWords, stripInvisible } from "./text-guard";
import { addressOf, baseDomain, checkEml } from "./eml-guard";
import { bracketDepth, BUDGET, jsonShape, tableShape, tagDepth, within } from "./budget";
import { buildBundleManifest, verifyBundle } from "./manifest";
import { parseEml } from "../lib/extraction/eml";
import { parseCsv } from "../lib/extraction/parsers";
import { parseStoredState } from "../lib/data/validate-state";

const memStore = () => { const m = new Map<string, string>(); return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), get length() { return m.size; }, key: (i: number) => [...m.keys()][i] ?? null }; };

describe("failed-unlock backoff", () => {
  it("allows 3 free tries, then doubles, caps at 5 minutes, and locks out for 15 minutes from the 10th", () => {
    expect([0, 1, 2, 3, 4, 5, 6, 11, 12].map(delaySeconds)).toEqual([0, 0, 0, 1, 2, 4, 8, 900, 900].map((x, i) => (i === 7 ? LOCKOUT_S : x)));
    expect(delaySeconds(9)).toBe(64); expect(delaySeconds(20)).toBe(LOCKOUT_S);
    expect(Math.max(...[3, 4, 5, 6, 7, 8, 9, 10].slice(0, 7).map(delaySeconds))).toBeLessThanOrEqual(300);
  });
  it("counts the wait down from the last failure, and a clock set back cannot lengthen or shorten it past the delay", () => {
    const rec: FailRecord = { n: 5, t: 1_000_000 }; // 4 s
    expect(waitFor(rec, 1_000_000)).toBe(4);
    expect(waitFor(rec, 1_002_000)).toBe(2);
    expect(waitFor(rec, 1_004_000)).toBe(0);
    expect(waitFor(rec, 500_000)).toBe(4); // clock rolled back: still the delay, not the delay plus the rollback
    expect(waitFor(null, 1)).toBe(0); expect(waitFor({ n: NaN, t: 1 }, 1)).toBe(0);
    expect(afterFailure(null, 7)).toEqual({ n: 1, t: 7 });
  });
  it("a limiter persists failures, blocks, and a good unlock resets it", () => {
    const store = memStore(); let now = 10_000;
    const l = limiter("k", () => store, () => now);
    for (let i = 0; i < 3; i++) l.fail();
    expect(l.wait()).toBe(1); now += 1500; expect(l.wait()).toBe(0);
    l.fail(); expect(l.wait()).toBe(2);
    l.reset(); expect(l.wait()).toBe(0); expect(l.count()).toBe(0);
    store.setItem("k", "not json"); expect(l.wait()).toBe(0); // damaged record never locks anyone out
  });
});

describe("panic lock and wipe", () => {
  const deps = (over: Partial<PanicDeps> = {}) => { const s = memStore(); s.m.set("overbill:v1", "x"); s.m.set("overbill:vault", "y"); s.m.set("overbill:pw", "p"); s.m.set("overbill:theme", "dark"); s.m.set("other:key", "keep"); const drop = vi.fn(); const idb = vi.fn(async () => true); const session = { clear: vi.fn() }; return { s, drop, idb, session, d: { dropMemory: drop, storage: s, session, clearIdb: idb, ...over } as PanicDeps }; };
  it("lock only drops memory", async () => {
    const { s, drop, idb, d } = deps(); const r = await panic("lock", ["data"], d);
    expect(drop).toHaveBeenCalledOnce(); expect(r.removed).toEqual([]); expect(s.m.size).toBe(5); expect(idb).not.toHaveBeenCalled();
  });
  it("selected removes only the chosen groups", async () => {
    const { s, d, idb } = deps(); const r = await panic("selected", ["data"], d);
    expect(r.removed).toEqual(["overbill:v1"]); expect(s.m.has("overbill:vault")).toBe(true); expect(s.m.has("overbill:theme")).toBe(true); expect(idb).toHaveBeenCalledOnce();
    const b = deps(); await panic("selected", ["password", "settings"], b.d);
    expect([...b.s.m.keys()].sort()).toEqual(["other:key", "overbill:v1", "overbill:vault"]); expect(b.idb).not.toHaveBeenCalled();
  });
  it("all removes every Overbill key, the session and IndexedDB, and leaves other sites' keys", async () => {
    const { s, session, idb, d } = deps(); await panic("all", [], d);
    expect([...s.m.keys()]).toEqual(["other:key"]); expect(session.clear).toHaveBeenCalled(); expect(idb).toHaveBeenCalled();
  });
  it("drops memory first and reports what could not be cleared", async () => {
    const { s, drop, d } = deps({ clearIdb: async () => { throw new Error("blocked"); } });
    s.removeItem = () => { throw new Error("no"); };
    const r = await panic("all", [], d);
    expect(drop).toHaveBeenCalled(); expect(r.failed).toContain("indexeddb"); expect(r.failed).toContain("overbill:v1");
  });
});

describe("bidi, zero-width and homoglyph text", () => {
  it("strips direction overrides and zero-width characters, and nothing else", () => {
    expect(stripInvisible("NL91​ABNA‮0417⁦164300⁩﻿")).toBe("NL91ABNA0417164300");
    expect(stripInvisible("Café – 12,50 €")).toBe("Café – 12,50 €");
    const r = inspectText("pay ‮gnirts‬ now");
    expect(r.bidiOverride && r.invisible).toBe(true); expect(r.clean).toBe("pay gnirts now");
  });
  it("folds look-alike letters and finds mixed-script words, without flagging a genuine Russian or Greek word", () => {
    expect(foldConfusables("раураl.com")).toBe("paypal.com"); // Cyrillic р а у
    expect(mixedScriptWords("Аpple Inc")).toEqual(["Аpple"]);
    expect(mixedScriptWords("Москва Гамма")).toEqual([]);
    expect(imitatesLatin("сор")).toBe(true);
    expect(imitatesLatin("Привет")).toBe(false); // has letters with no Latin twin
    expect(imitatesLatin("Москва")).toBe(true); // every letter has a twin, so it can pass for "Mockba": only used on domain names, never on prose
  });
});

describe(".eml header checks", () => {
  it("reads addresses and registrable domains", () => {
    expect(addressOf('"Acme Billing" <Billing@Mail.Acme.COM>')).toEqual({ address: "billing@mail.acme.com", domain: "mail.acme.com" });
    expect(addressOf("nothing")).toBeNull();
    expect(baseDomain("mail.acme.com")).toBe("acme.com"); expect(baseDomain("shop.acme.co.uk")).toBe("acme.co.uk");
  });
  it("From and Reply-To on different domains is a high risk and holds payment", () => {
    const r = checkEml({ from: "Acme <billing@acme.com>", replyTo: "billing@acme-pay.net", subject: "Invoice", text: "Please find attached." });
    expect(r.risks.map((x) => x.kind)).toEqual(["reply_to_mismatch"]); expect(r.hold).toBe(true);
  });
  it("same organisation, different subdomain: no flag", () => {
    expect(checkEml({ from: "a@acme.com", replyTo: "b@billing.acme.com", returnPath: "<bounce@mail.acme.com>", text: "Invoice attached." })).toEqual({ risks: [], hold: false });
  });
  it("a different bounce address alone is noted but does not hold", () => {
    const r = checkEml({ from: "a@acme.com", returnPath: "<x@sendgrid.net>", text: "Invoice attached." });
    expect(r.risks.map((x) => x.kind)).toEqual(["return_path_mismatch"]); expect(r.hold).toBe(false);
  });
  it("a bank-detail change holds; urgency alone does not, but urgency with another sign does", () => {
    expect(checkEml({ from: "a@acme.com", text: "Please note our new bank details: pay to the new account." }).hold).toBe(true);
    expect(checkEml({ from: "a@acme.com", text: "This is urgent, please pay immediately." })).toMatchObject({ hold: false, risks: [{ kind: "urgency" }] });
    expect(checkEml({ from: "a@acme.com", replyTo: "z@other.org", text: "Pay immediately." }).hold).toBe(true);
  });
  it("a look-alike sender domain (Cyrillic letters or xn--) holds", () => {
    expect(checkEml({ from: "a@аcme.com", text: "x" }).risks.map((x) => x.kind)).toContain("lookalike_sender");
    expect(checkEml({ from: "a@xn--cme-9cd.com", text: "x" }).hold).toBe(true);
  });
  it("hidden characters are reported", () => {
    expect(checkEml({ from: "a@acme.com", text: "IBAN NL91​ABNA" }).risks.map((x) => x.kind)).toContain("hidden_characters");
  });
  it("parseEml carries the headers through and sets hold with the advice", () => {
    const raw = ["From: Acme <billing@acme.com>", "Reply-To: billing@acme-pay.net", "Return-Path: <b@acme.com>", "Subject: Invoice 7", "Content-Type: text/plain", "", "Pay to our new account. Urgent."].join("\r\n");
    const m = parseEml(new TextEncoder().encode(raw).buffer as ArrayBuffer);
    expect(m.replyTo).toBe("billing@acme-pay.net"); expect(m.hold).toBe(true);
    expect(m.warnings?.join(" ")).toContain("Out-of-band verification hold");
    const clean = parseEml(new TextEncoder().encode("From: a@acme.com\r\nSubject: Invoice\r\n\r\nAttached.").buffer as ArrayBuffer);
    expect(clean.hold).toBeUndefined();
  });
});

describe("parser resource budgets", () => {
  it("size, items and nesting are checked before work starts", () => {
    expect(within("bytes", BUDGET.bytes).ok).toBe(true); expect(within("bytes", BUDGET.bytes + 1)).toMatchObject({ ok: false, limit: "bytes" });
    const deep = Array.from({ length: 40 }).reduce<unknown>((a) => [a], 1);
    expect(jsonShape(deep)).toMatchObject({ ok: false, limit: "depth" });
    expect(jsonShape(Array.from({ length: 50 }, () => [1]))).toMatchObject({ ok: true, depth: 2 });
    expect(jsonShape([1, 2, 3], 32, 2)).toMatchObject({ ok: false, limit: "items" });
    expect(bracketDepth("[".repeat(100))).toMatchObject({ ok: false, limit: "depth" });
    expect(bracketDepth('{"a":"[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[[","b":[1]}')).toMatchObject({ ok: true, depth: 2 }); // brackets inside strings do not count
    expect(tagDepth("<a>".repeat(60))).toMatchObject({ ok: false, limit: "depth" });
    expect(tagDepth("<p>a<br>b<img src=x/></p>")).toMatchObject({ ok: true, depth: 1 });
  });
  it("a table with too many rows or columns is refused", () => {
    expect(tableShape("a,b\n".repeat(BUDGET.csvRows + 5))).toMatchObject({ ok: false, limit: "csvRows" });
    expect(tableShape(Array.from({ length: 250 }, (_, i) => `c${i}`).join(",") + "\n1")).toMatchObject({ ok: false, limit: "csvColumns" });
    expect(tableShape("description,quantity,unit_price\nx,1,2")).toEqual({ ok: true });
    expect(() => parseCsv("a,b\n".repeat(BUDGET.csvRows + 5), "EUR")).toThrow(/too many rows/);
  });
  it("a deeply nested backup is refused before it is parsed", () => {
    expect(parseStoredState(`{"version":1,"x":${"[".repeat(5000)}${"]".repeat(5000)}}`)).toBeNull();
  });
});

describe("export manifest SHA-256", () => {
  const files = [{ name: "a.html", content: "<p>één</p>" }, { name: "b.json", content: '{"x":1}' }];
  it("knows the SHA-256 of a known string", async () => {
    const m = await buildBundleManifest([{ name: "abc.txt", content: "abc" }], new Date("2026-12-06T00:00:00Z"));
    expect(m.files[0]).toEqual({ name: "abc.txt", bytes: 3, sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad" });
  });
  it("verifies untouched files in any order, and catches change, removal, addition and a doctored manifest", async () => {
    const m = JSON.stringify(await buildBundleManifest(files));
    expect(await verifyBundle([...files].reverse(), m)).toEqual({ ok: true, checked: 2 });
    expect(await verifyBundle([{ ...files[0], content: "<p>een</p>" }, files[1]], m)).toEqual({ ok: false, problems: ["a.html: changed after export."] });
    expect(await verifyBundle([files[0]], m)).toEqual({ ok: false, problems: ["b.json: missing."] });
    expect(await verifyBundle([...files, { name: "c.txt", content: "z" }], m)).toEqual({ ok: false, problems: ["c.txt: not in the manifest."] });
    const forged = JSON.parse(m); forged.files[0].sha256 = "0".repeat(64);
    const r = await verifyBundle(files, JSON.stringify(forged));
    expect(r.ok).toBe(false); expect(!r.ok && r.problems).toContain("The manifest itself was changed.");
    expect(await verifyBundle(files, "{}")).toMatchObject({ ok: false }); expect(await verifyBundle(files, "nope")).toMatchObject({ ok: false });
  });
});

describe("worker watchdog", () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.resetModules(); });
  it("a parse that never answers is stopped, the worker is destroyed, and the next file gets a fresh one", async () => {
    vi.useFakeTimers();
    const made: { terminate: ReturnType<typeof vi.fn>; onmessage: ((e: unknown) => void) | null; hang: boolean }[] = [];
    class FakeWorker {
      terminate = vi.fn(); onmessage: ((e: unknown) => void) | null = null; onerror = null; hang: boolean;
      constructor() { this.hang = made.length === 0; made.push(this); }
      postMessage(m: { id: number }) { if (!this.hang) queueMicrotask(() => this.onmessage?.({ data: { id: m.id, ok: true, value: { subject: "s", from: "f", text: "t", pdfs: [] } } })); }
    }
    vi.stubGlobal("window", {}); vi.stubGlobal("Worker", FakeWorker);
    const { parseEmlOffThread, PARSE_TIMEOUT_MS, ParseTimeout } = await import("../lib/extraction/parse-offthread");
    const first = parseEmlOffThread(new ArrayBuffer(8)); const caught = first.catch((e) => e);
    await vi.advanceTimersByTimeAsync(PARSE_TIMEOUT_MS + 10);
    expect(await caught).toBeInstanceOf(ParseTimeout);
    expect(made[0].terminate).toHaveBeenCalled();
    const second = await parseEmlOffThread(new ArrayBuffer(8));
    expect(made).toHaveLength(2); expect(second.subject).toBe("s");
  });
});

describe("panic wipe coverage", () => {
  const stored = ["overbill:recon:v1", "overbill-ws:main:overbill:v1", "unrelated:key"];
  const wipe = async (scope: "selected" | "all") => {
    const keys = [...stored];
    const storage = { get length() { return keys.length; }, key: (i: number) => keys[i] ?? null, removeItem: (k: string) => { keys.splice(keys.indexOf(k), 1); } };
    await panic(scope, ["data"], { dropMemory: () => {}, storage });
    return keys;
  };
  it.each(["selected", "all"] as const)("removes parked workspaces and reconciliation data (%s)", async (scope) => {
    expect(await wipe(scope)).toEqual(["unrelated:key"]);
  });
});
