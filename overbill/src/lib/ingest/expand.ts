import type { EmlContent } from "../extraction/eml";
import { parseEmlSandboxed } from "../extraction/sandbox-parser";
import { convertFile, extOf, fingerprint, INTAKE_EXT, makeFile, type Converted } from "./convert";
import type { Decoder } from "./images";
import { releaseBuffer, type BatchGuard } from "./batch-guard";
import { msgToEml } from "./msg";
import { readZip } from "./zip";

const WANTED = new RegExp(`\\.(${INTAKE_EXT.filter((e) => e !== "zip").join("|")})$`, "i");
export const MAX_ARCHIVE_BYTES = 25 * 1024 * 1024;
const IMAGE_NAME = /\.(png|jpe?g|webp|heic|heif|tiff?|bmp)$/i;

/** `taken` means the email's attachments are already in `files`; otherwise the email itself is still to be dealt with. */
export interface Expanded extends Converted { mails: { name: string; mail: EmlContent; file: File; taken: boolean }[]; /** True when the person stopped the run: what was opened so far is returned, nothing is deduplicated. */ cancelled?: boolean; /** Why the run stopped early on memory or storage pressure. Files not opened are listed in `rejected`. */ paused?: "memory" | "storage" }

export interface Progress { done: number; total: number; name: string }
export interface ExpandOptions { parse?: (b: ArrayBuffer) => Promise<EmlContent>; decode?: Decoder; onProgress?: (p: Progress) => void; /** Stops between files. The file being read when it fires is finished, then the run ends. */ signal?: AbortSignal; /** Asked before each file: waits while memory clears, stops the run cleanly when it does not or storage is full. */ guard?: BatchGuard }
const tick = () => new Promise<void>((r) => setTimeout(r, 0)); // lets the page paint and answer clicks between files

/**
 * Opens whatever was dropped, on this device: ZIP bundles, saved emails (.eml and Outlook .msg, with their attachments), spreadsheets, bank
 * files, Word, RTF, web pages, text and camera or scan formats. Everything comes out as something the bill reader understands. Identical
 * files in one batch are read once. A file that can't be read is listed with the reason, never dropped silently.
 */
export async function expandBundle(input: File[], parseOrOpts: ExpandOptions | ((b: ArrayBuffer) => Promise<EmlContent>) = {}): Promise<Expanded> {
  const o: ExpandOptions = typeof parseOrOpts === "function" ? { parse: parseOrOpts } : parseOrOpts;
  const parse = o.parse ?? parseEmlSandboxed;
  const out: Expanded = { files: [], texts: [], statements: [], mails: [], notes: [], rejected: [] };
  let total = Math.min(input.length, 100), done = 0, started = 0;
  const take = (c: Converted) => { out.files.push(...c.files); out.texts.push(...c.texts); out.statements.push(...c.statements); out.notes.push(...c.notes); out.rejected.push(...c.rejected); };
  async function one(f: File, fromZip: boolean) {
    if (o.signal?.aborted) return;
    if (out.paused) { out.rejected.push({ name: f.name, reason: `${f.name}: not opened (the run paused). Add it again in a smaller batch.` }); done++; return; }
    if (o.guard) {
      const g = await o.guard(f.size);
      if (!g.ok) { out.paused = g.reason; out.notes.push(g.message); out.rejected.push({ name: f.name, reason: `${f.name}: not opened (${g.reason === "memory" ? "low memory" : "storage full"}). Add it again later.` }); done++; return; }
      if (g.note && !out.notes.includes(g.note)) out.notes.push(g.note);
    }
    started++;
    o.onProgress?.({ done, total, name: f.name });
    // One file that cannot even be looked at (deleted, unreadable, a reader that throws) is listed with its reason; the others carry on.
    try { await open(f, fromZip); } catch (e) { out.rejected.push({ name: f.name, reason: `${f.name}: ${e instanceof Error && e.message ? e.message : "could not be read."}` }); } finally { done++; o.onProgress?.({ done, total, name: f.name }); await tick(); }
  }
  async function open(f: File, fromZip: boolean) {
    let ext = extOf(f.name);
    if (ext === "zip" && !fromZip) {
      if (f.size > MAX_ARCHIVE_BYTES) { out.rejected.push({ name: f.name, reason: `${f.name} is larger than 25 MB.` }); return; }
      const zipBuf = await f.arrayBuffer();
      try {
        const z = await readZip(zipBuf, WANTED);
        total += z.files.length;
        // Each entry is dropped as soon as it is read, so a big archive never holds every file at once.
        const before = started;
        for (const e of z.files) { const data = e.data; e.data = new Uint8Array(0); await one(makeFile(e.name, data as BlobPart), true); }
        const opened = started - before;
        out.notes.push(`${f.name}: ${opened === z.files.length ? `${opened} file${opened === 1 ? "" : "s"}` : `${opened} of ${z.files.length} files`} unpacked on this device.`, ...z.skipped.slice(0, 5));
      } catch (e) { out.rejected.push({ name: f.name, reason: `${f.name}: ${e instanceof Error ? e.message : "could not be opened."}` }); }
      finally { releaseBuffer(zipBuf); }
      return;
    }
    if (ext === "msg" && f.size <= MAX_ARCHIVE_BYTES) {
      try { f = makeFile(f.name.replace(/\.msg$/i, ".eml"), msgToEml(await f.arrayBuffer())); ext = "eml"; out.notes.push(`${f.name.replace(/\.eml$/i, ".msg")} was opened as an Outlook message on this device.`); }
      catch (e) { out.rejected.push({ name: f.name, reason: `${f.name}: ${e instanceof Error ? e.message : "could not be read."}` }); return; }
    }
    if ((ext !== "eml" && ext !== "msg") || f.size > MAX_ARCHIVE_BYTES) { take(await convertFile(f, { decode: o.decode })); return; }
    let mail: EmlContent;
    const mailBuf = await f.arrayBuffer();
    try { mail = await parse(mailBuf); } catch { out.files.push(f); return; } finally { releaseBuffer(mailBuf); } // the normal reader will say what is wrong
    const files = mail.files ?? [];
    const docs = [...mail.pdfs, ...files.filter((x) => !IMAGE_NAME.test(x.name))];
    // Pictures are usually logos; they are only used when there is nothing else and no billing table.
    const images = files.filter((x) => IMAGE_NAME.test(x.name) && x.data.byteLength > 30_000);
    const attached = docs.length ? docs : mail.billLines?.length ? [] : images;
    if (attached.length) { // An attachment recognised by its content type may carry no usable extension (or an encoded name): give it one, or it is refused.
      for (const a of attached) {
        const name = a.name.replace(/[/\\]/g, "_");
        await one(makeFile(WANTED.test(name) || !mail.pdfs.includes(a) ? name : `${name.replace(/[^\w. -]+/g, "_").slice(0, 80)}.pdf`, a.data), true);
      }
      out.notes.push(`${f.name}: ${attached.length} attachment${attached.length === 1 ? "" : "s"} taken out.`);
    }
    out.mails.push({ name: f.name, mail, file: f, taken: attached.length > 0 });
  }
  for (const f of input.slice(0, 100)) { if (o.signal?.aborted) break; await one(f, false); }
  if (o.signal?.aborted) { out.cancelled = true; return out; }
  if (input.length > 100) out.notes.push(`${input.length - 100} files were not opened: add at most 100 at once.`);
  await dedupe(out);
  return out;
}

/** The same bytes twice in one batch (a file and the same file inside a ZIP, say) are read once. */
async function dedupe(out: Expanded) {
  const seen = new Set<string>();
  const keep = async <T,>(items: T[], key: (t: T) => Promise<string>, name: (t: T) => string): Promise<T[]> => {
    const kept: T[] = [];
    for (const it of items) { const k = await key(it); if (seen.has(k)) out.notes.push(`${name(it)} is the same as a file already added, so it was read once.`); else { seen.add(k); kept.push(it); } }
    return kept;
  };
  out.files = await keep(out.files, async (f) => `f:${await fingerprint(await f.arrayBuffer())}`, (f) => f.name);
  out.texts = await keep(out.texts, (t) => fingerprint(t.text).then((h) => `t:${h}`), (t) => t.name);
  out.statements = await keep(out.statements, (s) => fingerprint(s.csv).then((h) => `s:${h}`), (s) => s.name);
}
