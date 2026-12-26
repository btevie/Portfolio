import { preprocessForOcr, VisionRejected } from "./vision-preprocess";

self.onmessage = async (e: MessageEvent<{ source: Blob; rotate: 0 | 90 | 180 | 270 }>) => {
  try { self.postMessage({ ok: true, value: await preprocessForOcr(e.data.source, e.data.rotate) }); }
  catch (err) { self.postMessage({ ok: false, rejected: err instanceof VisionRejected ? err.message : undefined }); }
};
