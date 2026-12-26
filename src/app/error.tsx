"use client";
import { useState } from "react";
import { downloadBlob } from "@/lib/download";

// The data layer is loaded on demand: this boundary ships with every page, and the search pages must not carry the app or its engine.
const dataLayer = () => Promise.all([import("@/lib/data/repository"), import("@/lib/data/entity-store"), import("@/lib/data/idb-mirror")]);

/** Whatever copy of the person's data can still be read: the saved text, the large-data records, the sealed copy or the second copy. */
async function rescue(): Promise<{ text: string; name: string } | null> {
  const [, { entityLoad }, { kvGet, mirrorLoad }] = await dataLayer();
  const get = (k: string) => { try { return window.localStorage.getItem(k); } catch { return null; } };
  const sealed = get("overbill:vault");
  if (sealed) {
    let text: string | null = sealed;
    let inIdb = false;
    try { inIdb = !!JSON.parse(sealed).inIdb; } catch { /* the text itself is the copy */ }
    if (inIdb) {
      // The sealed copy lives in IndexedDB. If it cannot be read, do not hand over the small marker as if it were the data.
      try { text = (await kvGet<string>("vault-sealed")) ?? null; } catch { throw new Error("sealed copy unreadable"); }
    }
    if (text) return { text, name: "overbill-locked-data.json" };
  }
  // No sealed copy to hand over: fall through to the other copies instead of giving up.
  const plain = get("overbill:v1");
  if (plain) return { text: plain, name: "overbill-backup.json" };
  if (get("overbill:big")) { const big = await entityLoad().catch(() => null); if (big) return { text: JSON.stringify(big), name: "overbill-backup.json" }; }
  const copy = await mirrorLoad();
  return copy ? { text: copy, name: "overbill-backup.json" } : null;
}

const btn = "min-h-11 cursor-pointer rounded-full border border-line-strong bg-surface px-4 text-sm font-medium";

/** Last line of defence: if the app breaks, offer a way back that does not cost the person their bills. */
export default function ErrorPage({ reset, error, retry }: { error: Error & { digest?: string }; reset: () => void; retry?: () => void }) {
  const [confirm, setConfirm] = useState(false);
  const [msg, setMsg] = useState("");
  const download = () => void rescue().then((r) => {
    if (!r) return setMsg("No saved data could be found to download in this browser.");
    downloadBlob(r.text, r.name, "application/json"); setMsg("Download started. Check the file is there before you reset anything.");
  }, () => setMsg("Your saved data could not be read just now. Do not reset. Try reloading first."));
  return (
    <div role="alert" className="mx-auto max-w-lg px-6 py-20 text-center">
      <h1 className="text-2xl font-semibold">Something went wrong</h1>
      <p className="mt-2 text-sm text-muted-foreground">Overbill hit an unexpected error. Your bills are most likely still saved in this browser. Try again first. If it keeps happening, download a copy before you reset anything.</p>
      {error?.digest && <p className="mt-2 text-xs text-muted-foreground">Reference: <code className="select-all">{error.digest}</code></p>}
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        <button type="button" onClick={() => (retry ?? reset)()} className={`${btn} !border-transparent !bg-primary text-primary-foreground`}>Try again</button>
        <button type="button" onClick={download} className={btn}>Download backup</button>
        {!confirm && <button type="button" onClick={() => setConfirm(true)} className={btn}>Reset the app…</button>}
      </div>
      {confirm && (
        <div className="mt-4 rounded-xl border border-bad-line p-4 text-sm">
          <p>Resetting removes the current saved data from this browser and opens the sample bills. Download a backup first if you have not.</p>
          <div className="mt-3 flex flex-wrap justify-center gap-3">
            <button type="button" onClick={() => setConfirm(false)} className={btn}>Cancel</button>
            <button type="button" onClick={() => void dataLayer().then(([{ safeReset }]) => { safeReset(); window.location.reload(); }, () => setMsg("The reset could not load. Reload the page and try again."))} className={`${btn} text-bad`}>Yes, reset</button>
          </div>
        </div>
      )}
      {msg && <p role="status" className="mt-4 text-sm text-muted-foreground">{msg}</p>}
    </div>
  );
}
