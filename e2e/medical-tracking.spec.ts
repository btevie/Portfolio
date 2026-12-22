import { expect, test as base } from "@playwright/test";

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

test.use({ viewport: { width: 390, height: 844 } }); // a phone

/** Panels open with a spring. A tap made while the target is still sliding lands beside it, so wait until it holds still. */
async function tapWhenStill(target: import("@playwright/test").Locator) {
  let last = "", same = 0;
  await expect.poll(async () => { const now = JSON.stringify(await target.boundingBox()); same = now === last ? same + 1 : 0; last = now; return same; }, { intervals: [150] }).toBeGreaterThanOrEqual(3);
  await target.click();
}

test("medical bill: checks gate the pay run, the insurer figure is compared, dates need a source, drafts are copy-only", async ({ page }) => {
  await page.goto("/demo");
  await expect(page).toHaveURL(/\/dashboard/);
  await page.goto("/invoices/inv-lumen-7");
  await page.getByRole("tab", { name: "Medical & notes" }).click();
  await page.getByRole("button", { name: "Mark it as medical" }).click();
  await openChecks(page);
  const tracker = page.getByTestId("medical-tracker");
  await expect(tracker).toBeVisible();
  await expect(tracker).toContainText("Ask for an itemised bill");

  // Held in the pay run until both checks are ticked.
  await page.goto("/pay-run");
  await expect(page.getByText(/Medical bill, waiting on you: insurer statement not matched yet/)).toBeVisible();

  await page.goto("/invoices/inv-lumen-7");
  await openChecks(page);
  await expect(page.getByLabel("I received an itemised bill")).toBeChecked(); // ticked from the bill's own lines
  await expect(tracker).toContainText("lines on this bill");
  await page.getByLabel(/I matched my insurer statement/).check();
  await expect(tracker).toContainText("ticked by you on");
  await page.goto("/pay-run");
  await expect(page.getByText(/Medical bill, waiting on you/)).toHaveCount(0);

  // Insurer figure: a comparison of two numbers, flagged as not confirmed.
  await page.goto("/invoices/inv-lumen-7");
  await openChecks(page);
  await page.getByRole("tab", { name: "Insurer" }).click();
  await page.getByLabel(/Patient responsibility/).fill("100.00");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(tracker).toContainText(/higher than your statement/);
  await expect(tracker).toContainText("Not confirmed");

  // A date must say where it came from.
  await page.getByRole("tab", { name: "Dates & visit" }).click();
  await page.getByLabel("Date", { exact: true }).fill("2030-01-15");
  await page.getByLabel("What it is for").fill("Appeal window ends");
  await page.getByRole("button", { name: "Add date" }).click();
  await expect(tracker.getByRole("alert")).toContainText("where this date came from");
  await page.getByLabel("Where this date came from").fill("collection letter dated 3 Nov");
  await page.getByRole("button", { name: "Add date" }).click();
  await expect(tracker).toContainText("Source you gave: collection letter dated 3 Nov");

  // The hold request is a draft: no patient details, honest about what it cannot do, never sent.
  await page.getByRole("tab", { name: "To check" }).click();
  await page.getByRole("button", { name: "Request a hold (not a legal stay)" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("not a legal stay");
  await expect(dialog.locator("#med-draft")).toHaveValue(/\[account number\]/);
  await expect(dialog.getByTestId("unfilled-notice")).toContainText("[account number]");
  await dialog.getByLabel(/Your account number/).fill("AC-12345");
  await dialog.getByLabel(/Your account number/).press("Enter");
  await expect(dialog.locator("#med-draft")).toHaveValue(/account reference is AC-12345\./);
  await expect(dialog.getByTestId("unfilled-notice")).not.toContainText("[account number]");
  await dialog.getByLabel(/Your account number/).fill("");
  await dialog.getByLabel(/Your account number/).press("Enter");
  await expect(dialog.locator("#med-draft")).toHaveValue(/\[account number\]/);
  await dialog.getByRole("button", { name: "Copy" }).click();
  await expect(dialog).toContainText("Nothing was sent");
  await dialog.getByRole("button", { name: "Close", exact: true }).first().click();

  // No AI second opinion for health data.
  await page.getByRole("tab", { name: "Findings" }).click();
  await page.getByText("More details").click();
  await page.getByRole("button", { name: /Which checks ran/ }).click();
  await expect(page.getByText(/AI second opinion is switched off for medical bills/)).toBeVisible();

  // No horizontal overflow on a phone.
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await page.getByRole("tab", { name: "Medical & notes" }).click();
  await tracker.screenshot({ path: "test-results/medical-tracker-phone.png" });
});

/** Waits until the page height has stopped changing. */
async function settled(page: import("@playwright/test").Page) {
  await page.waitForFunction(() => new Promise<boolean>((done) => { const h = document.documentElement.scrollHeight; setTimeout(() => done(document.documentElement.scrollHeight === h), 400); }));
}

test("medical bill: statement lines, plan year questions and visit grouping", async ({ page }) => {
  await page.goto("/demo");
  await expect(page).toHaveURL(/\/dashboard/);
  await page.goto("/invoices/inv-lumen-7");
  await page.getByRole("tab", { name: "Medical & notes" }).click();
  await page.getByRole("button", { name: "Mark it as medical" }).click();
  await openChecks(page);
  const tracker = page.getByTestId("medical-tracker");

  // Statement lines: typed in, never guessed into a pairing.
  await page.getByRole("tab", { name: "Insurer" }).click();
  await tracker.getByRole("button", { name: /Compare line by line/ }).click();
  await settled(page); // the section is still growing: a click during that can start on the button and end on a field
  await tracker.getByRole("textbox", { name: "Statement line" }).fill("Blood test");
  await tracker.getByLabel("Code (optional)").fill("80053");
  await tracker.getByLabel(/You owe/).fill("40.00");
  await tapWhenStill(tracker.getByRole("button", { name: "Add line" }));
  await expect(tracker).toContainText("On the statement but not matched to a line on the bill");
  await tracker.getByLabel("Code (optional)").fill("not a code");
  await tracker.getByRole("textbox", { name: "Statement line" }).fill("x");
  await tracker.getByLabel(/You owe/).fill("1");
  await tapWhenStill(tracker.getByRole("button", { name: "Add line" }));
  await expect(tracker.getByRole("alert").first()).toContainText("billing code is 3 to 8");

  // Plan year: a question, not a verdict.
  await tracker.getByRole("button", { name: /Your plan year/ }).click();
  await tracker.getByLabel("Out-of-pocket maximum").fill("100.00");
  await tracker.getByLabel("Out-of-pocket paid so far").fill("90.00");
  await expect(tracker.getByLabel("Out-of-pocket maximum")).toHaveValue("100.00");
  await tapWhenStill(tracker.getByRole("button", { name: "Save plan figures" }));
  await expect(tracker).toContainText(/left before your out-of-pocket maximum/);

  // Visit grouping.
  await page.getByRole("tab", { name: "Dates & visit" }).click();
  await tracker.getByRole("button", { name: /Group with the same visit/ }).click();
  await settled(page);
  await tracker.getByLabel("Visit or stay").fill("Hospital stay Nov 2026");
  await tracker.getByLabel("Visit or stay").blur();
  await expect(tracker).toContainText("Hospital stay Nov 2026: 1 bill");
  await tracker.getByLabel(/One statement figure for the whole visit/).fill("50.00");
  await tapWhenStill(tracker.getByRole("button", { name: "Save", exact: true }).last());
  await expect(tracker).toContainText(/more than the statement figure/);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});

test("local AI helper: says it is not needed, explains Ollama in plain words, and a failed check is calm", async ({ page }) => {
  await page.goto("/demo");
  await expect(page).toHaveURL(/\/dashboard/);
  await page.goto("/settings");
  await page.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: "Checks" }).click();
  const help = page.getByTestId("local-ai-help");
  await help.scrollIntoViewIfNeeded();
  await expect(help).toContainText(/You don.t need this/);
  await expect(help).toContainText("Photos and scans, read on your device");
  await help.getByText(/I.d still like to try it/).click();
  await expect(help).toContainText("a free program called Ollama");
  await expect(help.getByLabel("Copy: download the AI model")).toBeVisible();
  await help.getByRole("button", { name: /Check that it.s ready/ }).click();
  await expect(help.getByRole("status")).toContainText(/Ready\.|Not ready\./);
});

test("a bill wrongly marked medical can be changed back", async ({ page }) => {
  await page.goto("/invoices/inv-lumen-7");
  await page.getByRole("tab", { name: "Medical & notes" }).click();
  await page.getByRole("button", { name: "Mark it as medical" }).click();
  await expect(page.getByRole("tab", { name: "Medical & notes" })).toBeVisible();
  await page.getByRole("button", { name: "Remove the medical label" }).click();
  await expect(page.getByTestId("medical-tracker")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Mark it as medical" })).toBeVisible();
});
