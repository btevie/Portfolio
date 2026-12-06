import type { EmlContent } from "../extraction/eml";
import type { MailLink } from "../extraction/links";
import { parseEmlSandboxed } from "../extraction/sandbox-parser";
import { readZip } from "./zip";

const WANTED = /\.(pdf|csv|png|jpe?g|webp|eml)$/i;
const MIME: Record<string, string> = { pdf: "application/pdf", csv: "text/csv", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", eml: "message/rfc822" };
const file = (name: string, data: BlobPart) => new File([data], name, { type: MIME[name.split(".").pop()!.toLowerCase()] ?? "" });
export const MAX_ARCHIVE_BYTES = 25 * 1024 * 1024;

/** `taken` means the email's attachments are already in `files`; otherwise the email itself is still to be dealt with. */
export interface Expanded { files: File[]; mails: { name: string; mail: EmlContent; file: File; taken: boolean }[]; notes: string[]; /** Portal and cancellation links, by the file that came out of that email. */ links: Map<File, MailLink[]> }

/**
 * Opens ZIP bundles and saved emails on this device. Attachments become files of their own. An email without invoice attachments is
 * returned with its parsed content, so the caller can decide whether it is a bill or a reply.
 */
export async function expandBundle(input: File[], parse: (b: ArrayBuffer) => Promise<EmlContent> = parseEmlSandboxed): Promise<Expanded> {
  const out: Expanded = { files: [], mails: [], notes: [], links: new Map() };
  async function one(f: File, fromZip: boolean) {
    const ext = f.name.split(".").pop()?.toLowerCase();
    if (ext === "zip" && !fromZip) {
      if (f.size > MAX_ARCHIVE_BYTES) { out.notes.push(`${f.name} is larger than 25 MB.`); return; }
      try {
        const z = await readZip(await f.arrayBuffer(), WANTED);
        for (const e of z.files) await one(file(e.name, e.data as BlobPart), true);
        out.notes.push(`${f.name}: ${z.files.length} file${z.files.length === 1 ? "" : "s"} unpacked on this device.`, ...z.skipped.slice(0, 5));
      } catch (e) { out.notes.push(`${f.name}: ${e instanceof Error ? e.message : "could not be opened."}`); }
      return;
    }
    if (ext !== "eml" || f.size > MAX_ARCHIVE_BYTES) { out.files.push(f); return; }
    let mail: EmlContent;
    try { mail = await parse(await f.arrayBuffer()); } catch { out.files.push(f); return; } // the normal reader will say what is wrong
    const docs = [...mail.pdfs, ...(mail.files ?? []).filter((x) => /\.csv$/i.test(x.name))];
    // Pictures are usually logos; they are only used when there is nothing else and no billing table.
    const images = (mail.files ?? []).filter((x) => /\.(png|jpe?g|webp)$/i.test(x.name) && x.data.byteLength > 30_000);
    const attached = docs.length ? docs : mail.billLines?.length ? [] : images;
    const from = out.files.length;
    if (attached.length) { // An attachment recognised by its content type may carry no usable extension (or an encoded name): give it one, or it is refused.
      for (const a of attached) { const name = a.name.replace(/[/\\]/g, "_"); out.files.push(file(WANTED.test(name) || !mail.pdfs.includes(a) ? name : `${name.replace(/[^\w. -]+/g, "_").slice(0, 80)}.pdf`, a.data)); } out.notes.push(`${f.name}: ${attached.length} attachment${attached.length === 1 ? "" : "s"} taken out.`); }
    if (mail.links?.length) for (const x of attached.length ? out.files.slice(from) : [f]) out.links.set(x, mail.links);
    out.mails.push({ name: f.name, mail, file: f, taken: attached.length > 0 });
  }
  for (const f of input.slice(0, 100)) await one(f, false);
  if (input.length > 100) out.notes.push(`${input.length - 100} files were not opened: add at most 100 at once.`);
  return out;
}
