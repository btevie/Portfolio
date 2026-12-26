import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => { await page.addInitScript(() => localStorage.setItem("overbill:business-tools", "1")); }); // the advanced tools are off by default
test.use({ permissions: ["clipboard-read", "clipboard-write"] });
test("a copied message is recorded only after a yes, and the case shows one next letter", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/invoices/inv-northwind-7"); await page.waitForSelector("html[data-hydrated]");
  await page.getByRole("button", { name: /^Ask for .* back$/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Other ways to send" }).click();
  const more = dialog.getByText("Share or copy instead");
  if (await more.isVisible()) await more.click();
  await dialog.getByRole("button", { name: /^(Copy|Copied to clipboard)$/ }).last().click();
  const ask = dialog.getByRole("region", { name: "Did you send it?" });
  await expect(ask).toBeVisible();
  await ask.getByRole("button", { name: "Not yet" }).click();
  await expect(ask).toBeHidden();
  await dialog.getByRole("button", { name: /^(Copy|Copied to clipboard)$/ }).last().click();
  await ask.getByRole("button", { name: "Yes, record it" }).click();
  await page.waitForTimeout(800);
  await page.goto("/disputes"); await page.waitForSelector("html[data-hydrated]");
  await page.getByRole("button", { name: /Possible expired promo/ }).click();
  await expect(page.getByRole("region", { name: "Next letter" }).first()).toBeVisible();
  await page.getByRole("dialog").getByText("History and more").click();
  await expect(page.getByRole("button", { name: "Download case evidence" }).first()).toBeVisible();
  expect(errors).toEqual([]);
});
test("a phone gets a paste button", async ({ browser }) => {
  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, permissions: ["clipboard-read", "clipboard-write"] })).newPage();
  await page.goto("/invoices/new"); await page.waitForSelector("html[data-hydrated]");
  await page.evaluate(() => navigator.clipboard.writeText("Vendor: Acme\nWidget 2 x 10.00 = 20.00\nTotal: 20.00"));
  await page.getByRole("button", { name: "Paste a copied bill" }).click();
  await expect(page.locator("[data-job]").first()).toBeVisible();
});

test("joined photos are actually read, not rejected as an unknown file", async ({ page }) => {
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  await page.goto("/invoices/new"); await page.waitForSelector("html[data-hydrated]");
  await page.getByLabel("Choose invoice files").setInputFiles([{ name: "p1.png", mimeType: "image/png", buffer: png }, { name: "p2.png", mimeType: "image/png", buffer: png }]);
  await page.getByRole("button", { name: "Read 2 photos as one bill" }).click();
  const row = page.locator("[data-job]");
  await expect(row).toHaveCount(1);
  await expect(row).not.toHaveAttribute("data-state", "running", { timeout: 60_000 });
  await expect(row).not.toContainText("file type can't be read");
});

test("Ctrl+V on the upload page fills the box once and checks nothing by itself", async ({ page }) => {
  await page.goto("/invoices/new"); await page.waitForSelector("html[data-hydrated]");
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.setData("text/plain", "Vendor: Acme\nInvoice #: A-1\nWidget | 2 | 10.00 | 20.00\nTotal: 20.00");
    document.body.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect(page.locator("#paste")).toHaveValue(/Vendor: Acme/);
  await page.waitForTimeout(1500);
  await expect(page.locator("[data-job]")).toHaveCount(0);
});

test("the damaged-data screen restores a full backup file", async ({ page }) => {
  await page.goto("/dashboard"); await page.waitForSelector("html[data-hydrated]");
  await page.goto("/settings?tab=privacy"); await page.waitForSelector("html[data-hydrated]");
  const download = page.waitForEvent("download");
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("textbox", { name: "Type a command" }).fill("full backup");
  await page.keyboard.press("Enter");
  const file = await (await download).path();
  await page.evaluate(() => localStorage.setItem("overbill:v1", "{broken"));
  await page.reload();
  await expect(page.getByRole("heading", { name: "Your saved data is damaged" })).toBeVisible();
  await page.getByLabel("Choose backup file").setInputFiles(file);
  await expect(page.getByRole("heading", { name: "Your saved data is damaged" })).toBeHidden({ timeout: 15_000 });
});

test("pasted text waiting to be checked comes back in a new tab, once", async ({ page, context }) => {
  await page.goto("/invoices/new"); await page.waitForSelector("html[data-hydrated]");
  await page.getByRole("tab", { name: "Paste text" }).click();
  await page.locator("#paste").fill("Invoice from somewhere\nWidget 20.00");
  await page.getByRole("button", { name: "Check pasted invoice" }).click();
  await expect(page.locator("[data-job]")).toHaveAttribute("data-state", "review", { timeout: 20_000 });
  await page.waitForTimeout(500);
  await page.close();
  const next = await context.newPage();
  await next.goto("/invoices/new"); await next.waitForSelector("html[data-hydrated]");
  await expect(next.getByText(/Overbill was closed before/)).toBeVisible();
  await expect(next.locator("[data-job]")).toHaveCount(1);
});

test("one dispute button per charge opens the editor, and the tools under More details still open", async ({ page }) => {
  await page.goto("/invoices/inv-northwind-7"); await page.waitForSelector("html[data-hydrated]");
  await page.getByRole("button", { name: /^Ask for .* back$/ }).click();
  await expect(page.getByRole("dialog", { name: "Dispute or clarification note" })).toBeVisible();
  await page.getByRole("button", { name: "Close" }).click();
  await expect(page.getByTestId("quant-held")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Forensic analysis/ })).toHaveCount(0);
  await page.getByTestId("more-details").locator("> summary").click();
  await expect(page.getByRole("button", { name: /^Forensic analysis/ })).toBeVisible();
});

test("leaving the upload page and coming back keeps a bill waiting for confirmation", async ({ page }) => {
  await page.goto("/invoices/new"); await page.waitForSelector("html[data-hydrated]");
  await page.getByRole("tab", { name: "Paste text" }).click();
  await page.locator("#paste").fill("Invoice from somewhere\nWidget 20.00");
  await page.getByRole("button", { name: "Check pasted invoice" }).click();
  await expect(page.locator("[data-job]")).toHaveAttribute("data-state", "review", { timeout: 20_000 });
  await page.getByRole("link", { name: "Home" }).first().click();
  await expect(page).toHaveURL(/dashboard/);
  await page.goBack();
  await expect(page.locator("[data-job]")).toHaveCount(1);
});
