import { expect, test as base, type Page } from "@playwright/test";

const test = base.extend({
  page: async ({ page }, use) => {
    const goto = page.goto.bind(page);
    page.goto = async (url, options) => {
      const res = await goto(url, options);
      await page.waitForFunction(() => document.documentElement.dataset.hydrated === "1");
      await page.waitForLoadState("networkidle");
      return res;
    };
    await use(page);
  },
});

/** A valid saved profile with no data at all: what a person sees after "Start empty". */
const EMPTY = {
  version: 1, user: { id: "u1", name: "Sam", email: "sam@example.com", company: "" },
  vendors: [], invoices: [], contractRates: [], recovery: [], credits: [], decisions: {},
  settings: {
    currency: "EUR", sensitivity: "balanced", thresholds: { info: 5, review: 10, high: 20 }, tolerance: "0.01", exceptions: [],
    defaults: { dateFormat: "iso", timezone: "UTC", paymentTermsDays: 30 },
    reminders: { overdueReview: true, upcomingDue: true, vendorReply: true, reviewAfterDays: 7, dueWithinDays: 7, replyAfterDays: 14, browser: false },
    setup: { defaultsConfirmed: true, dismissed: true }, privacy: { keepUploadedFiles: false, analytics: false }, disabledRules: [],
  },
};

const ROUTES = ["/dashboard", "/invoices", "/vendors", "/disputes", "/payments", "/pay-run", "/reconcile", "/triage", "/todo", "/subscriptions", "/outlook", "/close", "/data", "/settings", "/phone", "/help", "/vendors/nope", "/invoices/nope"];
const SIZES = [{ width: 375, height: 812 }, { width: 1280, height: 800 }];

async function bad(page: Page, route: string) {
  const w = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, inner: window.innerWidth }));
  expect(w.scroll, `${route}: page is ${w.scroll}px wide on a ${w.inner}px screen`).toBeLessThanOrEqual(w.inner);
  const text = await page.locator("main").innerText();
  expect(text.trim().length, `${route}: main area is blank`).toBeGreaterThan(20);
  expect(text, `${route}: raw value leaked into the page`).not.toMatch(/\bNaN\b|\bundefined\b|\[object Object\]|Infinity/);
  const clipped = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("main button, main a")].filter((e) => e.offsetParent && !e.closest("[role=tablist], .overflow-x-auto, .overflow-x-scroll") && e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().right > window.innerWidth + 1).map((e) => (e.textContent ?? "").trim().slice(0, 30)));
  expect(clipped, `${route}: controls pushed off the screen`).toEqual([]);
}

for (const size of SIZES) {
  test(`empty profile: every screen says what to do next (${size.width}px)`, async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize(size);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.addInitScript((s) => { if (!localStorage.getItem("overbill:v1")) localStorage.setItem("overbill:v1", JSON.stringify(s)); }, EMPTY);
    for (const route of ROUTES) {
      await page.goto(route).catch((e) => { if (!/ERR_ABORTED/.test(String(e))) throw e; }); // a screen that redirects aborts the first load
      await page.waitForFunction(() => document.documentElement.dataset.hydrated === "1");
      await page.waitForLoadState("networkidle");
      await bad(page, route);
    }
    expect(errors, "uncaught errors while browsing an empty profile").toEqual([]);
  });
}

test("a full or blocked browser store shows a clear message with a one-click backup", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("/settings");
  await page.getByRole("button", { name: "Reminders" }).click();
  // From now on the browser refuses to store the profile, as it does when the quota is full (and no IndexedDB fallback exists).
  await page.evaluate(() => {
    const real = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k: string, v: string) { if (k === "overbill:v1" || k === "overbill:big") throw new DOMException("full", "QuotaExceededError"); return real.call(this, k, v); };
    Object.defineProperty(window, "indexedDB", { value: undefined, configurable: true });
  });
  await page.getByRole("switch", { name: "Overdue reviews" }).click();
  const alert = page.getByRole("alert").filter({ hasText: "Couldn’t save to this browser" });
  await expect(alert).toBeVisible();
  const download = page.waitForEvent("download");
  await alert.getByRole("button", { name: "Download a copy now" }).click();
  expect((await download).suggestedFilename()).toBe("overbill-backup.json");
});
