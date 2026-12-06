import { defineConfig } from "vitest/config";
import path from "node:path";
export default defineConfig({
  test: { include: ["src/**/*.test.ts"], environment: "node", retry: 2, testTimeout: 30_000 },
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
});
