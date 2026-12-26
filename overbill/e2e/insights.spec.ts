import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => { await page.addInitScript(() => localStorage.setItem("overbill:business-tools", "1")); }); // the advanced tools are off by default

test("triage approves with the keyboard and can undo", async ({ page }) => {
  await page.goto("/triage");
  await page.waitForSelector("html[data-hydrated]");
  const title = await page.getByTestId("triage-card").getByRole("heading").innerText();
  await page.keyboard.press("a");
  await expect(page.getByRole("status").filter({ hasText: "approved" }).first()).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).first().click();
  await expect(page.getByTestId("triage-card").getByRole("heading")).toHaveText(title);
});

test("command palette filters overdue bills", async ({ page }) => {
  await page.goto("/dashboard");
  await page.waitForSelector("html[data-hydrated]");
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByLabel("Type a command").fill("> filter overdue > 50");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/pay=overdue&min=50/);
});

test("dashboard forecast runs in a worker; invoice shows tones, what-if and trace", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/invoices");
  await page.waitForSelector("html[data-hydrated]");
  await page.getByRole("button", { name: /Audit health and insights/ }).click(); // the forecast sits inside this folded section
  await page.getByRole("button", { name: /Spend forecast/ }).click();
  await expect(page.getByText("Middle month")).toBeVisible();
  await page.goto("/invoices/inv-meridian-4?dispute=1");
  await page.getByRole("button", { name: /Change tone, language/ }).click();
  await page.getByRole("radio", { name: "Final Notice" }).click();
  await expect(page.getByLabel(/Draft note/)).toHaveValue(/Final notice: disputed invoice/);
  await page.keyboard.press("Escape");
  await page.getByText("More details").click();
  await page.getByRole("button", { name: /What if/ }).click();
  await expect(page.getByText(/3 years:/)).toBeVisible();
  await page.getByRole("tab", { name: "Findings" }).click();
  await page.getByRole("button", { name: "Show the evidence" }).first().click();
  const trace = page.getByText("Rule trace").locator("visible=true").first();
  await trace.evaluate((el) => (el as HTMLElement).click()); // a DOM click: the page re-scrolls under a real one, so it never counts as settled
  await expect(page.getByText(/"threshold_used"/).first()).toBeVisible();
  expect(errors).toEqual([]);
});

test("x-ray view renders an attached PDF and outlines a line", async ({ page }) => {
  await page.goto("/invoices/inv-meridian-4");
  await page.waitForSelector("html[data-hydrated]");
  await page.getByRole("tab", { name: "Line items" }).click();
  const line = (await page.getByRole("table").first().locator("tbody tr td:first-child").first().innerText()).split("\n")[0].replace(/Fee$/, "").trim();
  const other = await page.context().newPage();
  await other.setContent(`<h1>Bill</h1><p>${line} 1 10.00 10.00</p>`);
  const pdf = await other.pdf();
  await other.close();
  await page.getByRole("tab", { name: "Findings" }).click();
  await page.getByText("More details").click();
  await page.getByRole("button", { name: /X-ray view/ }).click();
  await page.getByLabel("Attach the original PDF or photo", { exact: true }).and(page.locator("input")).setInputFiles({ name: "bill.pdf", mimeType: "application/pdf", buffer: pdf });
  await expect(page.getByAltText("Page 1 of the original bill")).toBeVisible();
  await page.getByRole("button", { name: new RegExp(line.slice(0, 15).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) }).first().hover();
  await expect(page.locator("div[aria-hidden].border-warn").first()).toBeVisible();
});

test("settings backup link opens the right tab", async ({ page }) => {
  await page.goto("/settings#backup");
  await expect(page.getByRole("button", { name: "Save with passkey" })).toBeVisible();
});

test("Check problems opens the one review screen, where a finding can be marked fine and undone", async ({ page }) => {
  await page.goto("/dashboard");
  await page.getByRole("link", { name: "Check problems" }).click();
  await expect(page).toHaveURL(/\/triage/);
  const card = page.getByTestId("triage-card");
  const fine = card.getByRole("button", { name: "This is fine" }).first();
  await expect(fine).toBeVisible();
  const before = await card.innerText();
  await fine.click();
  await expect.poll(() => card.innerText()).not.toBe(before);
  await page.getByRole("button", { name: "Undo" }).first().click();
  await expect.poll(() => card.innerText()).toBe(before);
});
