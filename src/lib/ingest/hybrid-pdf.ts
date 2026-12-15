import { looksLikeEInvoice } from "../audit/domains/einvoice";
import { MAX_XML_CHARS } from "../audit/domains/xml";

export interface EmbeddedFile { name: string; data: Uint8Array }

/** Names hybrid invoice standards give the embedded file, best first. */
const KNOWN_NAMES = [/^factur-?x\.xml$/i, /^zugferd-invoice\.xml$/i, /^xrechnung\.xml$/i, /^ZUGFeRD-invoice\.xml$/i, /^order-x\.xml$/i];

function decode(data: Uint8Array): string {
  // UTF-16 with a byte-order mark is allowed by XML; everything else is read as UTF-8.
  if (data.length >= 2 && ((data[0] === 0xff && data[1] === 0xfe) || (data[0] === 0xfe && data[1] === 0xff))) return new TextDecoder(data[0] === 0xff ? "utf-16le" : "utf-16be").decode(data);
  return new TextDecoder("utf-8").decode(data);
}

/**
 * The invoice XML among the files embedded in a PDF (Factur-X, ZUGFeRD, XRechnung), or null. An attachment is taken only when its
 * content is an invoice, whatever it is called, so an unrelated XML file or a spreadsheet inside the PDF is ignored. Order-X is an order, not an invoice.
 */
export function pickInvoiceXml(files: readonly EmbeddedFile[]): { name: string; xml: string } | null {
  const rank = (n: string) => { const i = KNOWN_NAMES.findIndex((r) => r.test(n)); return i < 0 ? 99 : i; };
  for (const f of [...files].sort((a, b) => rank(a.name) - rank(b.name))) {
    if (!/\.xml$/i.test(f.name) || f.data.byteLength === 0 || f.data.byteLength > MAX_XML_CHARS) continue;
    const xml = decode(f.data).replace(/^﻿/, "");
    if (looksLikeEInvoice(xml)) return { name: f.name, xml };
  }
  return null;
}
