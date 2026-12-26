import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.PW_PORT ?? 3100);

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  retries: 0,
  // GitHub's machines are slow and the dev server builds each page on its first visit, so allow longer there.
  timeout: process.env.CI ? 90_000 : 30_000,
  expect: { timeout: process.env.CI ? 20_000 : 5_000 },
  // On GitHub, failures also show on the run's summary page, without opening the log.
  reporter: process.env.CI ? [["list"], ["github"]] : [["list"]],
  use: { baseURL: `http://localhost:${PORT}`, trace: "retain-on-failure", permissions: ["clipboard-read", "clipboard-write"] },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: { command: `npm run dev -- -p ${PORT}`, url: `http://localhost:${PORT}/dashboard`, reuseExistingServer: true, timeout: 120_000 },
});
