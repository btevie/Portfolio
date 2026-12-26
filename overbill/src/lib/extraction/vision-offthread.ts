import { preprocessForOcr, VisionRejected } from "./vision-preprocess";

type Prepared = Awaited<ReturnType<typeof preprocessForOcr>>;

/**
 * Cleans up a photo in its own worker so the page keeps answering taps. Same code either way: without worker canvas support,
 * or if the worker fails, it runs on the page's thread instead.
 */
export function preprocessOffThread(source: Blob, rotate: 0 | 90 | 180 | 270): Promise<Prepared> {
  const inline = () => preprocessForOcr(source, rotate);
  if (typeof Worker === "undefined" || typeof OffscreenCanvas === "undefined") return inline();
  let w: Worker;
  try { w = new Worker(new URL("./vision.worker.ts", import.meta.url), { type: "module" }); } catch { return inline(); }
  return new Promise<Prepared>((resolve, reject) => {
    const done = (run: () => void) => { w.terminate(); run(); };
    w.onmessage = (e: MessageEvent<{ ok: boolean; value?: Prepared; rejected?: string }>) => done(() => {
      if (e.data.ok) resolve(e.data.value!);
      else if (e.data.rejected) reject(new VisionRejected(e.data.rejected));
      else inline().then(resolve, reject);
    });
    w.onerror = () => done(() => { inline().then(resolve, reject); });
    w.postMessage({ source, rotate });
  });
}
