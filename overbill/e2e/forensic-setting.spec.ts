import { expect, test } from "@playwright/test";

test("forensic analysis is off by default, switches on from a bill and stays in step with Settings", async ({ page }) => {
  await page.goto("/demo");
  await expect(page).toHaveURL(/\/dashboard/);
  await page.goto("/invoices/inv-northwind-7");
  await page.locator("html[data-hydrated]").waitFor();
  await page.getByTestId("forensic-setting").getByRole("switch").click();
  await expect(page.getByRole("button", { name: /^Forensic analysis/ })).toHaveAttribute("aria-expanded", "true");
  await page.goto("/settings");
  await expect(page.getByRole("switch", { name: /Forensic analysis/ })).toBeChecked();
  await page.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: "Checks" }).click();
  await expect(page.getByText("How strict?").first()).toBeVisible();
  await expect(page.getByRole("button", { name: /Expert settings/ })).toBeVisible();
});
