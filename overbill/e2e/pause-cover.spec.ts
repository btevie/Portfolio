import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => { await page.addInitScript(() => localStorage.setItem("overbill:business-tools", "1")); });

test("pause a plan, then resume it", async ({ page }) => {
  await page.goto("/subscriptions?tab=add"); await page.waitForSelector("html[data-hydrated]");
  if (!(await page.locator("#sb-name").isVisible())) await page.getByRole("button", { name: /^Add/ }).first().click();
  await page.locator("#sb-name").fill("Test Gym");
  await page.locator("#sb-amt").fill("30");
  await page.getByRole("button", { name: "Add subscription" }).click();
  await expect(page.getByText("Added.")).toBeVisible();
  await page.goto("/subscriptions"); await page.waitForSelector("html[data-hydrated]");
  await page.getByRole("button", { name: /Test Gym/ }).first().click();
  await page.getByLabel("People sharing Test Gym").selectOption("3");
  await expect(page.getByText("Your part:")).toBeVisible();
  await page.getByLabel("Pause Test Gym until").fill("2030-01-01");
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(page.getByText(/Paused until/).first()).toBeVisible();
  await page.screenshot({ path: "test-results/pause-row.png" });
  await page.getByRole("button", { name: "Resume now" }).click();
  await expect(page.getByRole("button", { name: "Resume now" })).toHaveCount(0);
});

test("a return date set on a bill is kept", async ({ page }) => {
  await page.goto("/invoices/new"); await page.waitForSelector("html[data-hydrated]");
  await page.getByRole("tab", { name: "Paste text" }).click();
  await page.locator("#paste").fill("Fietsenmaker Jansen\nFactuurdatum: 04-11-2026\nVervaldatum: 18-11-2026\nReparatie 1 x 45,00 = 45,00\nTotaal EUR 45,00");
  await page.getByRole("button", { name: "Check pasted invoice" }).click();
  await page.getByRole("checkbox", { name: /I checked the highlighted/ }).check();
  await page.getByRole("button", { name: "Check this bill" }).click();
  await page.getByRole("link", { name: /See what we found|Open invoice|Open the bill/ }).first().click().catch(() => {});
  const card = page.getByTestId("cover-date");
  await card.getByText("+ Warranty date").click();
  await card.locator('input[type="date"]').fill("2030-05-01");
  await expect(card.getByText(/Warranty ends/)).toBeVisible();
  await page.reload(); await page.waitForSelector("html[data-hydrated]");
  await expect(card.getByText(/Warranty ends/)).toBeVisible();
  await card.screenshot({ path: "test-results/cover-card.png" });
});

test("a clean euro bill with an IBAN offers a payment code", async ({ page }) => {
  await page.goto("/invoices/new"); await page.waitForSelector("html[data-hydrated]");
  await page.getByRole("tab", { name: "Paste text" }).click();
  await page.locator("#paste").fill("Fietsenmaker Jansen\nFactuurdatum: 04-12-2026\nVervaldatum: 30-12-2030\nFactuurnummer: F-77\nReparatie 1 x 45,00 = 45,00\nTotaal EUR 45,00");
  await page.getByRole("button", { name: "Check pasted invoice" }).click();
  await page.getByRole("checkbox", { name: /I checked the highlighted/ }).check();
  await page.getByRole("button", { name: "Check this bill" }).click();
  await page.getByRole("link", { name: /See what we found|Open invoice|Open the bill/ }).first().click().catch(() => {});
  const card = page.getByTestId("pay-qr");
  await card.locator("..").screenshot({ path: "test-results/pills.png" });
  await card.getByText("Scan to pay").click();
  await card.getByLabel("IBAN on the bill").fill("NL91 ABNA 0417 1643 00");
  await expect(card.getByRole("img", { name: "Payment QR code" })).toBeVisible();
  await card.locator("..").screenshot({ path: "test-results/pay-qr.png" });
});
