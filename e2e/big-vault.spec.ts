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
test.use({ viewport: { width: 390, height: 844 }, acceptDownloads: true });
const PASS = "correct horse battery";
const ls = (page: Page, k: string) => page.evaluate((key) => window.localStorage.getItem(key), k);

test("a locked vault too big for localStorage is kept in IndexedDB and opens again", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("overbill:vault-inline-limit", "1000")); // stands in for several MB of data
  await page.goto("/demo");
  await page.goto("/settings");
  await page.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: /Privacy/ }).click();
  const lock = page.getByTestId("lock-settings");
  await lock.scrollIntoViewIfNeeded();
  await lock.getByLabel(/^Passphrase/).fill(PASS);
  await lock.getByLabel("Type it again").fill(PASS);
  await Promise.all([page.waitForEvent("download"), lock.getByRole("button", { name: /1\. Download a backup/ }).click()]);
  await lock.getByRole("checkbox", { name: /I understand/ }).check();
  await lock.getByRole("button", { name: /2\. Turn the lock on/ }).click();
  await expect(lock).toContainText("The lock is on");

  const pointer = await ls(page, "overbill:vault");
  expect(pointer).toContain('"inIdb":true');
  expect(pointer!.length).toBeLessThan(500); // a small pointer, not the data
  expect(await ls(page, "overbill:v1")).toBeNull();

  await page.reload();
  await expect(page.getByTestId("unlock-screen")).toBeVisible();
  await page.getByLabel("Password").fill(PASS);
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page.getByTestId("unlock-screen")).toHaveCount(0);
  await page.getByRole("link", { name: /^Bills/ }).first().click();
  await expect(page.locator('a[href="/invoices/inv-lumen-7"]').first()).toBeAttached();
});

test("turning the lock on removes the unencrypted large-data copy", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("overbill:big-limit", "1000")); // stands in for data too big for localStorage
  const plainRecords = () => page.evaluate(() => new Promise<number>((resolve, reject) => {
    const open = indexedDB.open("overbill-entities", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("rec");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const count = open.result.transaction("rec").objectStore("rec").count();
      count.onsuccess = () => { resolve(count.result); open.result.close(); };
    };
  }));
  await page.goto("/demo");
  await page.goto("/settings");
  await expect.poll(() => ls(page, "overbill:big")).toBe("1");
  expect(await plainRecords()).toBeGreaterThan(0);
  await page.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: /Privacy/ }).click();
  const lock = page.getByTestId("lock-settings");
  await lock.getByLabel(/^Passphrase/).fill(PASS);
  await lock.getByLabel("Type it again").fill(PASS);
  await Promise.all([page.waitForEvent("download"), lock.getByRole("button", { name: /1\. Download a backup/ }).click()]);
  await lock.getByRole("checkbox", { name: /I understand/ }).check();
  await lock.getByRole("button", { name: /2\. Turn the lock on/ }).click();
  await expect(lock).toContainText("The lock is on");
  expect(await ls(page, "overbill:big")).toBeNull();
  expect(await plainRecords()).toBe(0);

  await page.reload();
  await expect(page.getByTestId("unlock-screen")).toBeVisible();
  await page.getByLabel("Password").fill(PASS);
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page.getByTestId("unlock-screen")).toHaveCount(0);
  await page.getByRole("link", { name: /^Bills/ }).first().click();
  await expect(page.locator('a[href="/invoices/inv-lumen-7"]').first()).toBeAttached();
});
