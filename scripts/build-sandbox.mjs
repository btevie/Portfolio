// Bundles the sandboxed parser into public/sandbox/parser.js (one self-contained file, no imports at run time).
// The email parser itself also runs as a Web Worker INSIDE the frame: the worker's source is bundled first and embedded as a string
// (the frame has an opaque origin and no network, so it cannot load a worker file; it starts one from a blob: URL instead).
import { build } from "esbuild";
const common = { bundle: true, minify: true, format: "iife", target: "es2020", platform: "browser", legalComments: "none", logLevel: "warning" };
const worker = await build({ ...common, entryPoints: ["src/lib/extraction/parse.worker.ts"], write: false });
await build({ ...common, entryPoints: ["src/lib/extraction/sandbox-entry.ts"], outfile: "public/sandbox/parser.js", define: { __PARSER_WORKER_SRC__: JSON.stringify(worker.outputFiles[0].text) } });
