import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

test("redacted copy downloads from the palette and merges through the preview", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/data");
  await expect(async () => { // a click before the page is interactive does nothing
    const toggle = page.getByRole("button", { name: /Restore from a backup or export/ });
    if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
    await expect(page.getByTestId("storage-use")).toContainText("KB", { timeout: 2000 });
  }).toPass();
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByLabel("Type a command").fill("redacted");
  const [download] = await Promise.all([page.waitForEvent("download"), page.keyboard.press("Enter")]);
  const text = await readFile(await download.path(), "utf8");
  expect(text).not.toContain("Northwind");
  await page.getByLabel("Choose backup file", { exact: true }).setInputFiles({ name: "w.json", mimeType: "application/json", buffer: Buffer.from(text) });
  await page.getByRole("button", { name: "Preview merge instead" }).click();
  await expect(page.getByTestId("merge-preview")).toContainText("new");
  await page.getByRole("button", { name: "Merge", exact: true }).click();
  await expect(page.getByText(/^Merged\./)).toBeVisible();
  // The palette's own merge entry opens the same preview from any page.
  await page.goto("/dashboard");
  await page.getByLabel("Choose a file to merge").setInputFiles({ name: "w.json", mimeType: "application/json", buffer: Buffer.from(text) });
  await expect(page.getByTestId("merge-preview")).toContainText("identical");
  expect(errors).toEqual([]);
});
