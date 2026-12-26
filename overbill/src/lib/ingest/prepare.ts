import { preflightBytes } from "./problems";

export interface PrepareDeps {
  shrink: (f: File) => Promise<File>;
  validate: (f: File) => string | null;
  sniff: (f: File) => Promise<string | null>;
  maxBytes: number;
}
export interface Prepared { file: File; shrunk: boolean; /** Why the file cannot be checked, or null when it can. */ error: string | null }

/** Checks one file before any reader runs. It never throws: a file that cannot even be looked at comes back with its reason. */
export async function prepareFile(orig: File, deps: PrepareDeps): Promise<Prepared> {
  let file = orig;
  try { file = await deps.shrink(orig); } catch { file = orig; } // a failed shrink only means the normal size check applies
  try {
    const head = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
    const tail = new Uint8Array(await file.slice(Math.max(0, file.size - 4096)).arrayBuffer());
    const error = preflightBytes(file, head, tail, deps.maxBytes) ?? deps.validate(file) ?? (await deps.sniff(file));
    return { file, shrunk: file !== orig, error };
  } catch (e) {
    return { file, shrunk: false, error: `"${orig.name}" could not be opened${e instanceof Error && e.message ? ` (${e.message.slice(0, 120)})` : ""}. It may have moved or been deleted since you picked it.` };
  }
}

/** Every file is judged on its own: one that fails never stops the others. Order is kept. */
export const prepareBatch = (files: File[], deps: PrepareDeps): Promise<Prepared[]> => Promise.all(files.map((f) => prepareFile(f, deps)));
