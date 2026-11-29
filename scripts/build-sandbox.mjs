// Bundles the sandboxed parser into public/sandbox/parser.js (one self-contained file, no imports at run time).
import { build } from "esbuild";
await build({ entryPoints: ["src/lib/extraction/sandbox-entry.ts"], bundle: true, minify: true, format: "iife", target: "es2020", platform: "browser", outfile: "public/sandbox/parser.js", legalComments: "none", logLevel: "warning" });
