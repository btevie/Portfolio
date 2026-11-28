import { expect, test } from "@playwright/test";

test("data that outgrows localStorage moves to IndexedDB and survives a reload", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("overbill:big-limit", "2000")); // a tiny limit stands in for a 5 MB history
  await page.goto("/invoices/new");
  await page.waitForFunction(() => document.documentElement.dataset.hydrated === "1");
  await page.getByRole("tab", { name: "Paste text" }).click();
  await page.getByRole("button", { name: "Insert a sample invoice" }).click();
  await page.getByRole("button", { name: "Check pasted invoice" }).click();
  await expect(page.getByRole("link", { name: /See what we found|Open invoice/ })).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => page.evaluate(() => localStorage.getItem("overbill:big"))).toBe("1");
  expect(await page.evaluate(() => localStorage.getItem("overbill:v1"))).toBeNull();

  await page.goto("/invoices");
  await page.reload();
  await page.waitForFunction(() => document.documentElement.dataset.hydrated === "1");
  await expect(page.getByText("BT-88105").first()).toBeAttached({ timeout: 10_000 });
});

test("a second tab adopts big data saved in the first", async ({ browser }) => {
  const ctx = await browser.newContext();
  await ctx.addInitScript(() => localStorage.setItem("overbill:big-limit", "2000"));
  const a = await ctx.newPage();
  await a.goto("/invoices/new");
  await a.waitForFunction(() => document.documentElement.dataset.hydrated === "1");
  await a.getByRole("tab", { name: "Paste text" }).click();
  await a.getByRole("button", { name: "Insert a sample invoice" }).click();
  await a.getByRole("button", { name: "Check pasted invoice" }).click();
  await expect.poll(() => a.evaluate(() => localStorage.getItem("overbill:big"))).toBe("1");
  const b = await ctx.newPage();
  await b.goto("/invoices");
  await b.waitForFunction(() => document.documentElement.dataset.hydrated === "1");
  await expect(b.getByText("BT-88105").first()).toBeAttached({ timeout: 10_000 });
  // a change in tab A reaches tab B without a reload
  await a.goto("/invoices/new");
  await a.getByRole("tab", { name: "Paste text" }).click();
  await a.locator("#paste").fill("Vendor: Cedar Legal Services\nInvoice #: CL-1\nInvoice date: 2026-11-25\nDue date: 2026-12-25\nCurrency: EUR\nTax rate: 21%\nRetainer | 1 | 100.00 | 100.00\nSubtotal: 100.00\nTax: 21.00\nTotal: 121.00");
  await a.getByRole("button", { name: "Check pasted invoice" }).click();
  await expect(a.getByRole("link", { name: /See what we found|Open invoice/ })).toBeVisible({ timeout: 15_000 });
  await expect(b.getByText("CL-1").first()).toBeAttached({ timeout: 10_000 });
  await ctx.close();
});
