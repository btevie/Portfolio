import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { createSeedState } from "../data/seed";
import { billTable, parseEml } from "../extraction/eml";
import { extractInvoice } from "../extraction";
import type { RecoveryRecord } from "../types";
import { expandBundle } from "./expand";
import { matchReply, mentions, replyEvent } from "./reply-link";
import { crc32, readZip } from "./zip";

const enc = new TextEncoder();
const buf = (s: string) => enc.encode(s).buffer as ArrayBuffer;
function zip(files: [string, string, boolean?][], tamper = false): ArrayBuffer {
  const parts: Buffer[] = [], central: Buffer[] = [];
  let offset = 0;
  for (const [name, text, deflate] of files) {
    const raw = Buffer.from(text), data = deflate ? deflateRawSync(raw) : raw, n = Buffer.from(name), crc = (crc32(raw) ^ (tamper ? 1 : 0)) >>> 0;
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(deflate ? 8 : 0, 8); local.writeUInt32LE(crc, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(deflate ? 8 : 0, 10); c.writeUInt32LE(crc, 16); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(offset, 42);
    parts.push(local, n, data); central.push(c, n); offset += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(central), end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
  const all = Buffer.concat([...parts, dir, end]);
  return all.buffer.slice(all.byteOffset, all.byteOffset + all.length) as ArrayBuffer;
}
const html = "<p>Invoice number: AC-9</p><p>Invoice date: 2026-11-01</p><p>Due date: 2026-12-01</p><p>Currency: EUR</p><table><tr><th>Description</th><th>Qty</th><th>Unit price</th><th>Amount</th></tr><tr><td>Hosting</td><td>2</td><td>€10.00</td><td>€20.00</td></tr><tr><td colspan=3>Total</td><td>€20.00</td></tr></table>";
const mail = (headers: string, body: string, type = "text/plain") => `${headers}\r\nContent-Type: ${type}; charset=utf-8\r\n\r\n${body}`;

describe("zip", () => {
  const wanted = /\.(csv|eml)$/i;
  it("unpacks stored and deflated files, ignoring paths and other types", async () => {
    const z = await readZip(zip([["../../a/one.csv", "x,y"], ["two.csv", "a".repeat(500), true], ["run.exe", "no"], ["__MACOSX/._one.csv", "junk"]]), wanted);
    expect(z.files.map((f) => f.name)).toEqual(["one.csv", "two.csv"]);
    expect(new TextDecoder().decode(z.files[1].data)).toBe("a".repeat(500));
    expect(z.skipped).toHaveLength(1);
  });
  it("refuses damaged archives", async () => {
    expect((await readZip(zip([["a.csv", "x"]], true), wanted)).files).toEqual([]);
    await expect(readZip(buf("not a zip at all, definitely"), wanted)).rejects.toThrow(/ZIP/);
  });
});

describe("email", () => {
  it("reads an HTML billing table into an invoice that needs confirmation", async () => {
    expect(billTable(html)).toEqual(["Hosting | 2 | €10.00 | €20.00", "Total: €20.00"]);
    const e = await extractInvoice({ kind: "file", name: "a.eml", type: "message/rfc822", size: 1, data: buf(mail('From: "Acme BV" <bill@acme.test>', html, "text/html")) }, { defaultCurrency: "EUR" });
    expect(e).toMatchObject({ vendorName: "Acme BV", number: "AC-9", total: "20.00" });
    expect(e.lines).toHaveLength(1);
    expect(e.lowConfidence).toContain("total");
  });
  it("takes attachments out of emails inside a ZIP", async () => {
    const eml = ['Content-Type: multipart/mixed; boundary="X"', "", "--X", "Content-Type: text/plain", "", "see attached", "--X", 'Content-Type: text/csv; name="bill.csv"', "", "description,quantity,unit_price", "A,1,2.00", "--X--", ""].join("\r\n");
    const out = await expandBundle([new File([zip([["m.eml", eml, true]])], "b.zip")], async (b) => parseEml(b));
    expect(out.files.map((f) => f.name)).toEqual(["bill.csv"]);
    expect(out.mails.map((m) => m.taken)).toEqual([true]);
  });
});

describe("review fixes", () => {
  it("keeps purchases whose name starts like a total, and a charge without a quantity", () => {
    const row = (...c: string[]) => `<tr>${c.map((x) => `<td>${x}</td>`).join("")}</tr>`;
    expect(billTable(`<table>${row("Description", "Qty", "Unit price", "Amount")}${row("Tax advisory", "1", "100.00", "100.00")}${row("Total care plan", "1", "5.00", "5.00")}${row("Shipping", "", "5.00", "5.00")}${row("VAT 21%", "23.10")}${row("Total (incl. VAT)", "133.10")}</table>`))
      .toEqual(["Tax advisory | 1 | 100.00 | 100.00", "Total care plan | 1 | 5.00 | 5.00", "Shipping | 1 | 5.00 | 5.00", "Tax: 23.10", "Total: 133.10"]);
  });
  it("does not find an invoice number inside an amount or a longer reference", () => {
    expect(mentions("we charged 10.01 euro", "1001")).toBe(false);
    expect(mentions("ref 5100123", "1001")).toBe(false);
    expect(mentions("about invoice 1001.", "1001")).toBe(true);
    expect(mentions("Re: ac 1001", "AC-1001")).toBe(true);
  });
  it("names a PDF attachment that arrived without an extension", async () => {
    const eml = ['Content-Type: multipart/mixed; boundary="X"', "", "--X", 'Content-Type: application/pdf; name="invoice"', "Content-Transfer-Encoding: base64", "", btoa("%PDF-1.4 x"), "--X--", ""].join("\r\n");
    const out = await expandBundle([new File([eml], "m.eml")], async (b) => parseEml(b));
    expect(out.files.map((f) => [f.name, f.type])).toEqual([["invoice.pdf", "application/pdf"]]);
  });
});

describe("vendor replies", () => {
  const state = createSeedState();
  const inv = state.invoices.find((i) => i.id === "inv-northwind-7")!;
  const open: RecoveryRecord = { id: "rec-t", vendorId: inv.vendorId, vendorName: inv.vendorName, invoiceId: inv.id, title: "Price rise", amount: "21.78", currency: "EUR", status: "disputed", notes: "", createdAt: "2026-11-01", updatedAt: "2026-11-01" };
  const reply = { subject: `Re: invoice ${inv.number}`, from: "Support <help@northwind.test>", text: "We will refund the difference.", date: "Tue, 10 Nov 2026 09:00:00 +0100" };
  it("links strongly only with sender and invoice number", () => {
    expect(matchReply(reply, [open], state.invoices)).toMatchObject({ strong: true });
    expect(matchReply({ ...reply, subject: "Re: your query" }, [open], state.invoices)).toMatchObject({ strong: false });
    expect(matchReply({ ...reply, from: "x@other.test" }, [open], state.invoices)).toBeNull();
    expect(matchReply({ ...reply, subject: "Invoice", text: "Pay now" }, [open], state.invoices)).toBeNull();
    expect(matchReply(reply, [{ ...open, status: "recovered" }], state.invoices)).toBeNull();
    expect(matchReply({ ...reply, text: "Invoice date: 2026-11-01\nTotal: 10.00" }, [open], state.invoices)).toBeNull();
    expect(replyEvent(reply, "2026-11-20")).toMatchObject({ kind: "reply", date: "2026-11-10" });
    expect(replyEvent({ ...reply, date: "garbage" }, "2026-11-20")).toMatchObject({ date: "2026-11-20" });
  });
});
