import { describe, expect, it } from "vitest";
import { decryptBackup, encryptBackup } from "./vault";
import { KeyStore } from "./crypto/key-store";
import { appendEntry, verifyEntries, type TamperEntry } from "./tamper-log";
import { safeCsvCell, safeCsvRow } from "./csv-safe";
import { parseXml } from "./audit/domains/xml";
import { parseEml } from "./extraction/eml";
import { cleanText } from "./extraction/sanitize";
import { driftScan, isDriftHeld } from "./ap/payee-drift";
import { ibanChangedVsHistory } from "./iban-guard";
import type { Invoice, PayeeBaseline } from "./types";

const PASS = "correct horse battery";
const mutate = (file: string, f: (o: Record<string, unknown>) => void) => { const o = JSON.parse(file); f(o); return JSON.stringify(o); };

describe("vault: authenticated header and unique IVs", () => {
  it("never reuses an IV or salt across backups", async () => {
    const files = await Promise.all(Array.from({ length: 6 }, () => encryptBackup("{}", PASS).then((f) => JSON.parse(f))));
    expect(new Set(files.map((f) => f.iv)).size).toBe(6);
    expect(new Set(files.map((f) => f.salt)).size).toBe(6);
    expect(atob(files[0].iv)).toHaveLength(12);
  });
  it("fails closed when any authenticated header field is changed or downgraded", async () => {
    const file = await encryptBackup("{\"a\":1}", PASS);
    for (const edit of [(o: Record<string, unknown>) => { o.version = 1; }, (o: Record<string, unknown>) => { o.iterations = 700_000; }, (o: Record<string, unknown>) => { o.iterations = 150_000; }])
      await expect(decryptBackup(mutate(file, edit), PASS)).rejects.toThrow(/Wrong passphrase|changed/);
  }, 60_000);
  it("refuses a swapped IV and gives no oracle between wrong passphrase and tampering", async () => {
    const file = await encryptBackup("{}", PASS), other = JSON.parse(await encryptBackup("{}", PASS));
    const a = await decryptBackup(mutate(file, (o) => { o.iv = other.iv; }), PASS).catch((e: Error) => e.message);
    const b = await decryptBackup(file, "another long passphrase").catch((e: Error) => e.message);
    expect(a).toBe(b);
  }, 60_000);
});

describe("key store lock", () => {
  const spec = { kind: "pbkdf2" as const, secret: PASS, salt: new Uint8Array(16), iterations: 1000 };
  it("uses a fresh IV per call and AAD is bound to the ciphertext", async () => {
    const ks = new KeyStore(), h = await ks.derive({ ...spec });
    const aad = new TextEncoder().encode("ctx-1");
    const a = await ks.encrypt(h, "x", aad), b = await ks.encrypt(h, "x", aad);
    expect(Buffer.from(a.iv).equals(Buffer.from(b.iv))).toBe(false);
    await expect(ks.decrypt(h, a.iv, a.data, new TextEncoder().encode("ctx-2"))).rejects.toThrow();
    expect(await ks.decrypt(h, a.iv, a.data, aad)).toBe("x");
  });
  it("clear() and drop() make every handle unusable", async () => {
    const ks = new KeyStore(), h1 = await ks.derive({ ...spec }), h2 = await ks.derive({ ...spec });
    const e = await ks.encrypt(h1, "x", null);
    ks.drop(h1);
    await expect(ks.decrypt(h1, e.iv, e.data, null)).rejects.toThrow(/locked/);
    ks.clear();
    await expect(ks.encrypt(h2, "x", null)).rejects.toThrow(/locked/);
  });
});

describe("hash-chain tamper detection", () => {
  const build = async () => { let l: TamperEntry[] = []; for (let i = 0; i < 4; i++) l = await appendEntry(l, { i, k: "e" }, `2026-12-0${i + 1}T00:00:00Z`); return l; };
  it("detects edit, deletion, reorder, insertion and a forged re-hash", async () => {
    const l = await build();
    expect(await verifyEntries(l)).toBe(-1);
    expect(await verifyEntries(l.map((e, i) => (i === 2 ? { ...e, event: { i: 99 } } : e)))).toBe(2);
    expect(await verifyEntries([l[0], l[2], l[3]])).toBe(1);
    expect(await verifyEntries([l[0], l[2], l[1], l[3]])).toBe(1);
    expect(await verifyEntries(l.map((e, i) => (i === 1 ? { ...e, hash: "0".repeat(64) } : e)))).toBe(1);
    expect(await verifyEntries(l.slice(1))).toBe(0); // dropping the head is caught
  });
});

describe("CSV formula escaping", () => {
  it.each(["=1+1", "+cmd|' /C calc'!A0", "-2+3", "@SUM(A1)", "\t=1", "\r=1", " =1", "​=1", "＝1+1", "|calc"])("neutralises %j", (v) => {
    expect(safeCsvCell(v).replace(/^"/, "")).toMatch(/^'/);
  });
  it("keeps plain numbers numeric, quotes separators, and drops control characters", () => {
    expect(safeCsvCell("-12.50")).toBe("-12.50");
    expect(safeCsvRow(["a,b", 'q"q', "x\u0000y"])).toBe('"a,b","q""q",xy');
  });
});

describe("hostile XML, e-mail and text", () => {
  it("refuses DTD, entities and XInclude and strips bidi from CDATA", () => {
    expect(() => parseXml('<!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/passwd">]><a>&x;</a>')).toThrow(/DTD|entities/);
    expect(() => parseXml('<a><xi:include xmlns:xi="http://www.w3.org/2001/XInclude" href="file:///etc/passwd"/></a>')).toThrow(/XInclude/);
    expect(parseXml("<a><![CDATA[Ac‮me​]]></a>").text).toBe("Acme");
  });
  it("cleanText removes bidi and control characters", () => {
    expect(cleanText("Ac‮me⁦ B\u0000V‏", 50)).toBe("Acme B V"); // control characters become a space, never silently join words
  });
  it("parseEml survives a header-injection and a MIME bomb without throwing out of bounds", () => {
    const b = (s: string) => Uint8Array.from(Buffer.from(s, "latin1")).buffer as ArrayBuffer;
    const e = parseEml(b("Subject: Invoice\r\nBcc: evil@x.test\r\nContent-Type: multipart/mixed; boundary=\"B\"\r\n\r\n" + "--B\r\nContent-Type: multipart/mixed; boundary=\"B\"\r\n\r\n".repeat(200) + "--B--\r\n"));
    expect(typeof e.text).toBe("string");
    expect(e.subject).not.toMatch(/[\r\n]/);
  });
});

describe("out-of-band payee hold", () => {
  const NL = "NL91ABNA0417164300", DE = "DE89370400440532013000";
  const baseline: PayeeBaseline = { iban: NL, accountSuffix: "4300", method: "bank_transfer", payee: "Acme BV", confirmedOn: "2026-01-01" };
  const inv = (iban: string, id = "i1"): Invoice => ({ id, vendorId: "v", vendorName: "Acme BV", number: "1", date: "2026-11-01", dueDate: "2026-11-30", currency: "EUR", lineItems: [], subtotal: "1", discounts: "0", fees: "0", taxAmount: "0", total: "1", paymentStatus: "unpaid", source: "upload", createdAt: 1, payDetails: { iban, payee: "Acme BV", method: "bank_transfer" } } as Invoice);
  it("holds a changed IBAN; clearing it for those details does not clear a later, different IBAN on the same bill", () => {
    const vendors = [{ id: "v", name: "Acme BV", category: "Software", billing: "fixed", monitoring: { enabled: true, notify: false } }] as never;
    const ap0 = { payeeBaselines: { v: baseline } };
    const first = driftScan([inv(DE)], vendors, ap0)["i1"];
    expect(first.hold).toBe(true);
    expect(isDriftHeld(first)).toBe(true);
    const ap1 = { ...ap0, verified: { i1: { sig: first.sig, on: "2026-12-06" } } };
    expect(isDriftHeld(driftScan([inv(DE)], vendors, ap1)["i1"])).toBe(false); // same details, person verified
    expect(isDriftHeld(driftScan([inv("GB29NWBK60161331926819")], vendors, ap1)["i1"])).toBe(true); // details changed again: held again
  });
  it("a zero-width or look-alike variant of the known IBAN is not silently accepted as unchanged text", () => {
    expect(ibanChangedVsHistory(`NL91 ABNA 0417 1643 ​01`, [NL]).changed).toBe(true);
  });
});
