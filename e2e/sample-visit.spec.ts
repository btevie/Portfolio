import { expect, test, type Page } from "@playwright/test";

const logged = (page: Page) => page.evaluate(() => (JSON.parse(localStorage.getItem("overbill:v1") ?? "{}").activity?.length ?? 0) as number);
const ready = (page: Page) => page.waitForSelector("html[data-hydrated]");
const sources = (page: Page) => page.evaluate(() => (JSON.parse(localStorage.getItem("overbill:v1") ?? '{"invoices":[]}').invoices as { source?: string }[]).map((i) => i.source === "demo"));

async function sampleAndOwn(page: Page) {
  await page.goto("/invoices/new"); await ready(page);
  await page.getByLabel("Choose invoice files").setInputFiles({ name: "acme.csv", mimeType: "text/csv", buffer: Buffer.from("description,quantity,unit_price\nWidget,1,20.00\n") });
  await page.getByLabel("Vendor", { exact: true }).fill("Acme Hosting");
  await page.getByLabel("Invoice number", { exact: true }).fill("A-1");
  await page.getByRole("checkbox", { name: /I checked the highlighted/ }).check();
  await page.getByRole("button", { name: "Check this bill" }).click();
  await expect.poll(async () => (await sources(page)).includes(false)).toBe(true);
  expect(await sources(page)).toContain(true);
}

test("sample bills go when the tab is closed, the person's own stay", async ({ page, context }) => {
  await sampleAndOwn(page);
  await page.reload(); await ready(page);
  expect(await sources(page)).toContain(true); // a reload is the same visit
  await expect.poll(() => logged(page)).toBeGreaterThan(0);
  const before = await logged(page);
  await page.close();
  const next = await context.newPage();
  await next.goto("/dashboard"); await ready(next);
  await expect.poll(() => sources(next)).toEqual([false]);
  expect(await logged(next)).toBeGreaterThanOrEqual(before); // the change history of real bills stays
});

test("log out removes the sample bills only", async ({ page }) => {
  await sampleAndOwn(page);
  await page.goto("/dashboard"); await ready(page);
  await page.getByRole("button", { name: "Your profile menu" }).first().click();
  await page.getByRole("menuitem", { name: "Log out" }).click();
  await expect.poll(() => sources(page)).toEqual([false]);
});
