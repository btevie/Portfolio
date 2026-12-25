import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => { await page.addInitScript(() => localStorage.setItem("overbill:business-tools", "1")); }); // the advanced tools are off by default

test("the command palette opens frontier diagnostics in forensic mode", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/invoices/inv-northwind-7");
  await page.waitForSelector("html[data-hydrated]");
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("textbox", { name: "Type a command" }).fill("audit proof");
  await expect(page.getByRole("dialog").getByText("Open audit proof for this bill")).toBeVisible();
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: /Frontier telemetry/ }).click();
  const panel = page.getByTestId("frontier-panel");
  for (const title of ["Billing shape drift", "Sequential evidence", "Dispute timing", "Fee loops", "Fisher-Rao", "persistent homology"]) await expect(panel.getByRole("heading", { name: new RegExp(title) })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  if (process.env.SHOTS) await panel.screenshot({ path: `${process.env.SHOTS}/frontier.png` });
  expect(errors).toEqual([]);
});
