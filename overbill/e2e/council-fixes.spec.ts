import { expect, test, type Page } from "@playwright/test";

const ready = (page: Page) => page.waitForFunction(() => document.documentElement.dataset.hydrated === "1");
const go = async (page: Page, path: string) => { await page.goto(path); await ready(page); };
/** A move inside the app, as a link would make it: a full load would forget the key. */
const push = async (page: Page, path: string) => {
  await page.evaluate((p) => (window as unknown as { next: { router: { push: (u: string) => void } } }).next.router.push(p), path);
  await expect(page).toHaveURL(new RegExp(`${path}$`));
};

test("an unlocked lock still closes while the privacy page is open", async ({ page }) => {
  await page.clock.install();
  await go(page, "/demo");
  await expect(page).toHaveURL(/\/dashboard/);
  await go(page, "/settings?tab=privacy");
  const lock = page.getByTestId("lock-settings");
  await lock.getByLabel(/^Passphrase/).fill("correct horse battery");
  await lock.getByLabel("Type it again").fill("correct horse battery");
  await Promise.all([page.waitForEvent("download"), lock.getByRole("button", { name: /1\. Download a backup/ }).click()]);
  await lock.getByRole("checkbox", { name: /I understand/ }).check();
  await lock.getByRole("button", { name: /2\. Turn the lock on/ }).click();
  await expect(lock).toContainText("The lock is on");
  await push(page, "/privacy");
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(1500); // the timer code arrives just after the page
  await page.clock.fastForward("40:00");
  await page.waitForTimeout(1500); // locking seals the latest copy first
  await push(page, "/dashboard");
  await expect(page.getByTestId("unlock-screen")).toBeVisible();
});

test("a shared file waits for a tap before it is read", async ({ page }) => {
  await go(page, "/dashboard");
  await page.evaluate(async () => {
    const box = await caches.open("overbill-shared");
    await box.put("/shared/0", new Response("Acme Ltd\nInvoice INV-9\nDate 2026-11-01\nTotal EUR 40.00\n", { headers: { "content-type": "text/plain", "x-name": "shared.txt" } }));
  });
  const before = await page.evaluate(() => localStorage.getItem("overbill:v1"));
  await go(page, "/invoices/new?shared=1");
  await expect(page.getByText("shared.txt").first()).toBeVisible();
  await page.waitForTimeout(2500);
  expect(await page.evaluate(() => localStorage.getItem("overbill:v1"))).toBe(before);
  await expect(page.getByLabel("Vendor", { exact: true })).toHaveCount(0);
});

test("a photo is cleaned up in a worker and read", async ({ page }) => {
  test.setTimeout(120_000);
  const workers: string[] = [];
  page.on("worker", (w) => workers.push(w.url()));
  await go(page, "/invoices/new");
  const png = await page.evaluate(() => {
    const c = document.createElement("canvas"); c.width = 1400; c.height = 900;
    const x = c.getContext("2d")!;
    x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height);
    x.fillStyle = "#000"; x.font = "48px Arial";
    ["Acme Supplies Ltd", "Invoice INV-2041", "Date 2026-11-01", "Paper boxes   2 x 20.00   40.00", "Total EUR 40.00"].forEach((t, i) => x.fillText(t, 80, 120 + i * 110));
    return c.toDataURL("image/png").split(",")[1];
  });
  await page.getByLabel("Choose invoice files").setInputFiles({ name: "photo.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
  await expect(page.getByLabel("Vendor", { exact: true }).or(page.getByText(/INV-2041/).first()).first()).toBeVisible({ timeout: 90_000 });
  expect(workers.some((u) => /vision/.test(u)) || workers.length >= 2).toBeTruthy();
});
