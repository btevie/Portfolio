import { expect, test } from "@playwright/test";

const LINKS = [["How it works", "/how-it-works"], ["Pricing", "/pricing"], ["Help", "/help"], ["Your data", "/data"], ["Privacy", "/privacy"], ["Terms", "/terms"]] as const;

test("every home page footer and header link opens its page", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const [name, path] of LINKS) {
    await page.goto("/");
    await page.getByRole("navigation", { name: "Footer" }).getByRole("link", { name, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  }
  for (const [name, path] of [["How it works", "/how-it-works"], ["Pricing", "/pricing"], ["Privacy", "/privacy"], ["Log in", "/log-in"], ["Sign up", "/sign-up"], ["See how it works", "/how-it-works"]] as const) {
    await page.goto("/");
    await page.locator(`a[href="${path}"]:visible`, { hasText: name }).first().click();
    await expect(page).toHaveURL(new RegExp(`${path}$`));
  }
  await page.goto("/");
  await page.getByRole("navigation", { name: "Footer" }).getByRole("link", { name: "Send feedback" }).click();
  await expect(page.getByText("No email app opened?")).toBeVisible();
});

test("Check a bill asks a new visitor to sign up", async ({ page }) => {
  await page.goto("/");
  await page.locator("html[data-hydrated]").waitFor();
  await page.getByRole("button", { name: "Check a bill, free" }).click();
  await expect(page).toHaveURL(/\/sign-up$/);
});
