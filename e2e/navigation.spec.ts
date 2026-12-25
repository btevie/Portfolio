import { expect, test } from "@playwright/test";

test("back from a bill returns to the filtered list", async ({ page }) => {
  await page.goto("/invoices?status=attention&sort=amount_desc");
  await page.locator("html[data-hydrated]").waitFor();
  await page.getByRole("table", { name: "Invoices and audit results" }).or(page.getByRole("list", { name: /^Invoices/ })).first().locator('a[href^="/invoices/"]').first().click();
  await expect(page).toHaveURL(/\/invoices\/[^/?]+$/, { timeout: 30_000 });
  await page.getByRole("main").getByRole("link", { name: "Bills", exact: true }).click();
  await expect(page).toHaveURL(/\/invoices\?status=attention&sort=amount_desc$/);
});

test("a phone can search, and its menu lists the screens", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 });
  await page.goto("/dashboard");
  await page.locator("html[data-hydrated]").waitFor();
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await page.getByLabel("Type a command").fill("subscriptions");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/subscriptions$/, { timeout: 30_000 });
  await page.getByRole("button", { name: "Open menu" }).click();
  const menu = page.getByRole("navigation", { name: "All screens" });
  for (const name of ["To do", "Subscriptions", "Bills to pay", "Help"]) await expect(menu.getByRole("link", { name, exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

test("with server login and no device lock, search, pins and alerts stay hidden too", async ({ page }) => {
  await page.goto("/dashboard");
  await page.locator("html[data-hydrated]").waitFor();
  // Save something once, then mark one sample bill as the person's own.
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByLabel("Type a command").fill("mark paid");
  await page.keyboard.press("Enter");
  const anyway = page.getByRole("dialog").getByRole("button", { name: /anyway/i });
  if (await anyway.isVisible({ timeout: 1500 }).catch(() => false)) await anyway.click();
  await expect.poll(() => page.evaluate(() => localStorage.getItem("overbill:v1") !== null)).toBe(true);
  await page.evaluate(() => localStorage.setItem("overbill:v1", localStorage.getItem("overbill:v1")!.replace('"source":"demo"', '"source":"upload","medical":true')));
  await page.route("**/api/auth/session", (r) => r.fulfill({ json: { enabled: true, stage: "full", user: { email: "sam@example.com", name: "Sam", totpEnabled: false } } }));
  await page.goto("/invoices");
  await expect(page.getByTestId("lock-required")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByLabel("Quick search")).toBeHidden();
  await expect(page.getByRole("button", { name: /^Notifications/ })).toBeHidden();
  await expect(page.getByRole("navigation", { name: "Pinned and recent" })).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+k");
  await expect(page.getByRole("dialog", { name: "Command palette" })).toHaveCount(0);
});
