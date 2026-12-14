import { expect, test as base, type Page } from "@playwright/test";

const test = base.extend({
  page: async ({ page }, use) => {
    const goto = page.goto.bind(page);
    page.goto = async (url, options) => {
      const res = await goto(url, options);
      await page.waitForFunction(() => document.documentElement.dataset.hydrated === "1");
      await page.waitForLoadState("networkidle");
      return res;
    };
    await use(page);
  },
});
/** The checks sit in a collapsed section on the invoice page: open it if it is closed. */
async function openChecks(page: import("@playwright/test").Page) {
  const b = page.getByRole("tab", { name: "Medical & notes" });
  if ((await b.getAttribute("aria-selected")) !== "true") await b.click();
}

/** Settings sections are a dropdown on a phone. */
async function openPrivacy(page: Page) {
  await page.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: /Privacy/ }).click();
}

test.use({ viewport: { width: 390, height: 844 }, acceptDownloads: true });

const PASS = "correct horse battery";
const ls = (page: Page, k: string) => page.evaluate((key) => window.localStorage.getItem(key), k);

test("the lock encrypts saved data, asks for the passphrase, and can be turned off without losing anything", async ({ page }) => {
  await page.goto("/demo");
  await expect(page).toHaveURL(/\/dashboard/);
  await page.goto("/settings");
  await openPrivacy(page);
  const lock = page.getByTestId("lock-settings");
  await lock.scrollIntoViewIfNeeded();
  await lock.getByLabel(/^Passphrase/).fill(PASS);
  await lock.getByLabel("Type it again").fill(PASS);
  await expect(lock.getByRole("button", { name: /2\. Turn the lock on/ })).toBeDisabled(); // needs the backup and the tick first
  const [download] = await Promise.all([page.waitForEvent("download"), lock.getByRole("button", { name: /1\. Download a backup/ }).click()]);
  expect(download.suggestedFilename()).toContain("encrypted");
  await lock.getByRole("checkbox", { name: /I understand/ }).check();
  await lock.getByRole("button", { name: /2\. Turn the lock on/ }).click();
  await expect(lock).toContainText("The lock is on");

  // No plaintext copy is left behind, and the sealed copy does not contain readable data.
  expect(await ls(page, "overbill:v1")).toBeNull();
  const sealed = await ls(page, "overbill:vault");
  expect(sealed).toBeTruthy();
  expect(sealed).not.toContain("Northwind");

  // A reload shows the unlock screen, not the data.
  await page.reload();
  await expect(page.getByTestId("unlock-screen")).toBeVisible();
  await expect(page.getByText("Northwind")).toHaveCount(0);
  await page.getByLabel("Password").fill("wrong passphrase!");
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page.getByTestId("unlock-screen").getByRole("alert")).toContainText("Wrong passphrase");
  await page.waitForTimeout(2200); // the wait after a wrong try
  await page.getByLabel("Password").fill(PASS);
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page.getByTestId("unlock-screen")).toHaveCount(0);

  // A reload locks again (the key lives only in memory), so from here the test moves around by clicking, as a person would.
  const toLumen = async () => {
    await page.getByRole("link", { name: /^Bills/ }).first().click();
    await page.locator('#main a[href="/invoices/inv-lumen-7"]').first().click(); // the list row, not the recent chip a phone hides
  };
  await toLumen();
  await page.getByRole("tab", { name: "Medical & notes" }).click();
  await page.getByRole("button", { name: "Mark it as medical" }).click();
  await openChecks(page);
  await expect(page.getByTestId("medical-tracker")).toBeVisible();
  await page.waitForTimeout(600); // the sealed copy is written a moment after each change

  // Lock now, then unlock: the change was saved sealed.
  await page.getByRole("button", { name: "Your profile menu" }).click();
  await page.getByRole("menuitem", { name: "Lock Overbill now" }).click();
  await expect(page.getByTestId("unlock-screen")).toBeVisible();
  await page.getByLabel("Password").fill(PASS);
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page.getByTestId("unlock-screen")).toHaveCount(0);
  await toLumen();
  await openChecks(page);
  await expect(page.getByTestId("medical-tracker")).toBeVisible();

  // Turning it off puts the data back, unchanged.
  await page.getByRole("button", { name: "Your profile menu" }).click();
  await page.getByRole("menuitem", { name: "Settings" }).click();
  await openPrivacy(page);
  await expect(page.getByTestId("lock-settings").getByRole("button", { name: "Turn the lock off" })).toBeDisabled(); // needs the password again
  await page.getByLabel("Password, to turn the lock off").fill("not the password");
  await page.getByTestId("lock-settings").getByRole("button", { name: "Turn the lock off" }).click();
  await expect(page.getByTestId("lock-settings")).toContainText("Wrong password");
  await page.getByLabel("Password, to turn the lock off").fill(PASS);
  await page.getByTestId("lock-settings").getByRole("button", { name: "Turn the lock off" }).click();
  await expect(page.getByTestId("lock-settings")).toContainText("The lock is off");
  expect(await ls(page, "overbill:vault")).toBeNull();
  expect(await ls(page, "overbill:v1")).toContain("medical");
});
