import { configDefaults, defineConfig } from "vitest/config";
import path from "node:path";

/** These measure time. Run beside 300 other files they time the machine's load, not the code, so they go last, one at a time. */
const TIMED = ["src/lib/data/perf-bench.test.ts", "src/lib/quant/perf-budget.test.ts", "src/lib/extraction/parse-text-perf.test.ts", "src/lib/integration-pass.test.ts"];

export default defineConfig({
  test: {
    environment: "node",
    projects: [
      { extends: true, test: { name: "unit", include: ["src/**/*.test.ts"], exclude: [...configDefaults.exclude, ...TIMED], sequence: { groupOrder: 0 } } },
      { extends: true, test: { name: "timed", include: TIMED, fileParallelism: false, sequence: { groupOrder: 1 } } },
    ],
  },
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
});
