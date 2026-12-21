/** Hands pasted text / dropped files from anywhere in the app to the upload flow. Files can't be serialised, so this lives in memory. */
export type Dropped = { files: File[]; text: string; /** Set when the paste or drop clearly names its kind, so the reader can apply the safer defaults. */ medical?: boolean; /** Called once the upload flow has taken the files, so the sender may then let go of its own copy. */ taken?: () => void };
type Listener = (d: Dropped) => void;

let pending: Dropped | null = null;
const listeners = new Set<Listener>();

export function deliver(d: Dropped): void {
  if (listeners.size) listeners.forEach((l) => l(d)); else pending = d;
}
export function takePending(): Dropped | null { const p = pending; pending = null; return p; }
export function subscribe(l: Listener): () => void { listeners.add(l); return () => { listeners.delete(l); }; }
