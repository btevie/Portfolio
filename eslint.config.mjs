import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Tool output / scratch directories, not project source.
    "public/pdf.worker.min.mjs", // vendored, minified pdf.js worker
    "public/ocr/**", // vendored tesseract bundles
    "public/sw.js",
    "public/sandbox/**", // built by scripts/build-sandbox.mjs
    ".playwright-mcp/**",
    ".21st/**",
    ".claude/**",
    "test-results/**",
    "playwright-report/**",
  ]),
  {
    // A name left over from "take this key out of the object" (`const { a: _a, ...rest } = x`) is intentional.
    rules: { "@typescript-eslint/no-unused-vars": ["warn", { ignoreRestSiblings: true, varsIgnorePattern: "^_", argsIgnorePattern: "^_" }] },
  },
  {
    // Playwright fixtures expose a callback named `use`, which is not a React hook.
    files: ["e2e/**/*.ts"],
    rules: { "react-hooks/rules-of-hooks": "off" },
  },
]);

export default eslintConfig;
