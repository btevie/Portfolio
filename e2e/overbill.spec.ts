import { readFileSync } from "node:fs";
import { expect, test as base, type Page } from "@playwright/test";


/** Pages are server-rendered first; wait for hydration so clicks and file inputs are never lost to a race. */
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

test.beforeEach(async ({ page }) => { await page.addInitScript(() => localStorage.setItem("overbill:business-tools", "1")); }); // the advanced tools are off by default
const openDetails = (page: Page) => page.getByRole("tab", { name: "Line items" }).click();

const pdf = (name: string) => ({ name, mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 demo") });

const bill = (o: { vendor: string; number: string; date?: string; lines: string[]; subtotal: string; tax: string; total: string }) =>
  `Vendor: ${o.vendor}\nInvoice #: ${o.number}\nInvoice date: ${o.date ?? "2026-11-25"}\nDue date: 2026-12-25\nCurrency: EUR\nTax rate: 21%\n${o.lines.join("\n")}\nSubtotal: ${o.subtotal}\nTax: ${o.tax}\nTotal: ${o.total}`;

async function pasteAndCheck(page: Page, text: string) {
  await page.goto("/invoices/new");
  await page.getByRole("tab", { name: "Paste text" }).click();
  await page.locator("#paste").fill(text);
  await page.getByRole("button", { name: "Check pasted invoice" }).click();
  const link = page.getByRole("link", { name: /See what we found|Open invoice/ });
  await expect(link).toBeVisible({ timeout: 15_000 });
  await link.click();
}

test("1. dashboard loads with actionable figures", async ({ page }) => {
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { name: "Home", level: 1 })).toBeVisible();
  const kpis = page.getByRole("region", { name: "Key figures" });
  await expect(kpis).toContainText("Possible overcharges to review");
  await expect(kpis).toContainText("€478.56");
  await expect(page.getByTestId("demo-banner")).toBeVisible();
  await expect(page.getByTestId("plain-summary")).toContainText("5 of 34 bills to check");
  // the outlook and detail panels now live on the Outlook page, so Home stays light
  await expect(page.getByRole("heading", { name: "Spending outlook" })).toBeHidden();
  await page.goto("/outlook");
  await expect(page.getByRole("heading", { name: "Spending outlook" })).toBeVisible();
  await expect(page.getByText("Next 6 months (estimate)").first()).toBeVisible();
  await expect(page.getByText("Vendor price changes")).toBeVisible();
});

test("2. navigation works", async ({ page }) => {
  await page.goto("/dashboard");
  for (const [link, heading] of [["Bills", "Bills"], ["Disputes", "Disputes"], ["Settings", "Settings"], ["Home", "Home"]] as const) {
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: link }).click();
    await expect(page.getByRole("heading", { name: heading, level: 1 })).toBeVisible();
  }
  await page.getByRole("link", { name: "Check a bill" }).first().click();
  await expect(page).toHaveURL(/\/invoices\/new/);
});

test("3. upload validates files, lets you remove them, and runs the flow", async ({ page }) => {
  await page.goto("/invoices/new");
  const input = page.getByLabel("Choose invoice files");
  const picker = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: /Add your bills/ }).click();
  await (await picker).setFiles({ name: "song.mp3", mimeType: "audio/mpeg", buffer: Buffer.from("hello") });
  await expect(page.locator("main [role=alert]")).toContainText("isn't a type Overbill can read");
  await page.getByRole("button", { name: "Remove song.mp3" }).click();
  await expect(page.getByRole("button", { name: "Remove song.mp3" })).toHaveCount(0); // the row is gone (a "Removed" toast with Undo still names the file)

  await input.setInputFiles({ name: "huge.pdf", mimeType: "application/pdf", buffer: Buffer.alloc(10 * 1024 * 1024 + 1) });
  await expect(page.locator("main [role=alert]")).toContainText("larger than 10 MB");
  await page.getByRole("button", { name: "Remove huge.pdf" }).click();

  const csv = (n: string) => ({ name: n, mimeType: "text/csv", buffer: Buffer.from("vendor,invoice_number,date,description,quantity,unit_price\nAcme Supplies,AC-1,2026-11-25,Paper,2,10.00\n") });
  await input.setInputFiles([csv("one.csv"), csv("two.csv")]);
  // picked files are read at once: no second button
  await expect(page.getByRole("button", { name: /Read and check \d+ invoice/ })).toHaveCount(0);
  await expect(page.getByRole("progressbar").or(page.getByText(/couldn't be extracted confidently|See what we found/)).first()).toBeVisible({ timeout: 15_000 });
});

test("4–8. pasted bills are analysed: clear, arithmetic, duplicate, price increase, new fee", async ({ page }) => {
  test.setTimeout(120_000);
  await pasteAndCheck(page, bill({ vendor: "Cedar Legal Services", number: "CL-1", lines: ["Monthly retainer | 1 | 138.00 | 138.00"], subtotal: "138.00", tax: "28.98", total: "166.98" }));
  await expect(page.getByRole("heading", { name: /Cedar Legal Services/, level: 1 })).toBeVisible();
  await expect(page.getByText("No findings")).toBeVisible();

  const resent = bill({ vendor: "Harbor Telecom", number: "HT-9001", date: "2026-11-03", lines: ["Business fibre 500/500 | 1 | 49.00 | 49.00"], subtotal: "49.00", tax: "10.29", total: "59.29" });
  await pasteAndCheck(page, resent);
  // The same bill sent again is caught at import: Overbill asks, and only "keep both" saves a second record.
  await page.goto("/invoices/new");
  await page.getByRole("tab", { name: "Paste text" }).click();
  await page.locator("#paste").fill(resent);
  await page.getByRole("button", { name: "Check pasted invoice" }).click();
  const prompt = page.getByTestId("dupe-prompt");
  await expect(prompt).toBeVisible({ timeout: 15_000 });
  await prompt.getByRole("button", { name: "Keep separate" }).click();
  const again = page.getByRole("link", { name: /See what we found|Open invoice/ });
  await expect(again).toBeVisible({ timeout: 15_000 });
  await again.click();
  await expect(page.getByText("The same file is saved twice").first()).toBeVisible();

  await page.goto("/invoices/new");
  await page.getByRole("tab", { name: "Paste text" }).click();
  await page.locator("#paste").fill(bill({ vendor: "Stackly Software", number: "STK-1", lines: ["Team plan – seats | 12 | 9.50 | 114.00"], subtotal: "114.00", tax: "23.94", total: "150.04" }));
  await page.getByRole("button", { name: "Check pasted invoice" }).click();
  // A total that does not add up is confirmed by the person before anything is saved.
  await page.getByRole("checkbox", { name: /I checked the highlighted fields/ }).check();
  await page.getByRole("button", { name: "Check this bill" }).click();
  const saved = page.getByRole("link", { name: /See what we found|Open invoice/ });
  await expect(saved).toBeVisible({ timeout: 15_000 });
  await saved.click();
  // The total does not add up, so no verdict is given: the banner names the unverified field and the exact gap.
  const banner = page.getByTestId("reconciliation-banner");
  await expect(banner).toContainText("Needs quick review: off by");
  await expect(banner.getByTestId("unverified-fields").locator('[data-field="total"]')).toBeVisible();
  await expect(page.getByText("Likely error")).toHaveCount(0);

  await pasteAndCheck(page, bill({ vendor: "Brightline Telecom", number: "BT-88200", lines: ["Business fibre 500/500 | 1 | 58.80 | 58.80", "Static IP address | 1 | 5.00 | 5.00 | fee", "Network administration fee | 1 | 7.50 | 7.50 | fee"], subtotal: "58.80", tax: "13.89", total: "85.19" }));
  await expect(page.getByText(/\(\+20\.0%\) with Brightline Telecom/).first()).toBeVisible();

  await pasteAndCheck(page, bill({ vendor: "Orbit Workspace", number: "OW-1", lines: ["Dedicated desk – monthly | 1 | 280.00 | 280.00", "Cleaning surcharge | 1 | 12.00 | 12.00 | fee"], subtotal: "280.00", tax: "58.80", total: "350.80" }));
  await expect(page.getByText(/New fee that wasn't on earlier invoices: "Cleaning surcharge"/).first()).toBeVisible();
});

test("5. seeded arithmetic discrepancy is detected", async ({ page }) => {
  await page.goto("/invoices/inv-stackly-4");
  await expect(page.getByText(/Line total differs from quantity × price/).first()).toBeVisible();
  await openDetails(page);
  await expect(page.getByRole("tabpanel").getByText("€114.00").locator("visible=true").first()).toBeVisible();
  await expect(page.getByRole("tabpanel").getByText("€124.00").locator("visible=true").first()).toBeVisible();
});

test("6. seeded duplicate invoice is detected", async ({ page }) => {
  await page.goto("/invoices/inv-orbit-resend");
  await expect(page.getByText("Exact duplicate of an invoice you already have").first()).toBeVisible();
  await expect(page.getByText("Likely error").first()).toBeVisible();
});

test("7. seeded price increase is an anomaly, not a confirmed error", async ({ page }) => {
  await page.goto("/invoices/inv-northwind-7");
  await expect(page.getByText(/15\.0% higher than the previous invoice|\+15\.0%/).first()).toBeVisible();
  await expect(page.getByText("Confirmed error", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Review needed").first()).toBeVisible();
});

test("8. clear invoice and legitimate variable-cost invoice show no findings", async ({ page }) => {
  await page.goto("/invoices/inv-brightline-4");
  await expect(page.getByText("No findings")).toBeVisible();
  await expect(page.getByText("Everything looks consistent").first()).toBeVisible();
  await page.goto("/invoices/inv-lumen-7");
  await expect(page.getByText("No findings")).toBeVisible();
  await openDetails(page);
  await expect(page.getByText("Change vs rolling 6-month average")).toBeVisible();
});

test("9. finding detail opens and shows evidence, confidence and uncertainty", async ({ page }) => {
  await page.goto("/invoices/inv-meridian-4");
  // findings start collapsed; opening and closing works
  await page.getByRole("button", { name: "Show the evidence" }).first().click();
  await page.getByRole("button", { name: "Hide the evidence" }).click();
  await page.getByRole("button", { name: "Show the evidence" }).first().click();
  await expect(page.getByRole("button", { name: "Hide the evidence" })).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByText("Why we flagged this", { exact: true })).toBeVisible();
  await expect(page.getByText(/Agreed rate \(entered by you\)/).first()).toBeVisible();
  await expect(page.getByText(/What we can.t be sure about/)).toBeVisible();
  // user, not the engine, promotes an anomaly to a confirmed error
  await page.getByRole("button", { name: "Yes, this is wrong" }).first().click();
  await expect(page.getByText("Confirmed error", { exact: true })).toBeVisible();
});

test("10. dispute note can be edited and copied; nothing is sent", async ({ page }) => {
  await page.goto("/invoices/inv-orbit-resend");
  await page.getByRole("button", { name: /Ask for .* back|Draft a question/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("never sends anything")).toBeVisible();
  const box = dialog.getByLabel(/Draft note/);
  await expect(box).toHaveValue(/Hello Orbit Workspace team/);
  await expect(box).toHaveValue(/It appears that/);
  const edited = "Hi Orbit — please confirm OW-2211 was only meant to be billed once. Thanks, Demo";
  // The app's security policy forbids reading the clipboard, so remember what it copies instead.
  await page.evaluate(() => { const write = navigator.clipboard.writeText.bind(navigator.clipboard); navigator.clipboard.writeText = (t: string) => { (window as unknown as { copied: string }).copied = t; return write(t); }; });
  await box.fill(edited);
  await expect(dialog.getByText("(edited)")).toBeVisible();
  await dialog.getByRole("button", { name: "Copy message" }).click();
  await expect(dialog.getByText("Copied to clipboard.")).toBeVisible();
  // Copying turns typographic dashes into plain ones, so the text pastes into any form.
  expect(await page.evaluate(() => (window as unknown as { copied: string }).copied)).toBe(edited.replace("—", "-"));
});

test("11. recovery status can be updated and stats follow", async ({ page }) => {
  await page.goto("/disputes");
  await expect(page.getByRole("region", { name: "Recovery figures" })).toContainText("€192.40");
  await page.getByRole("button", { name: "Duplicate November invoice OW-2211" }).click();
  const sheet = page.getByRole("dialog");
  // Money milestones are recorded as dated updates now, not picked from a status list.
  for (const [kind, label] of [["They promised money", "Amount (EUR): total the vendor agreed to"], ["Money received", "Amount (EUR)"]] as const) {
    const pick = sheet.getByRole("button", { name: kind });
    if (!(await pick.isVisible())) await sheet.getByRole("button", { name: "More choices" }).click();
    if ((await pick.getAttribute("aria-pressed")) !== "true") await pick.click(); // the usual next update is already chosen
    await sheet.getByLabel(label).fill("338.80");
    await sheet.getByRole("button", { name: "Save to timeline" }).click();
  }
  await sheet.getByText("History and more").click();
  await sheet.getByLabel("Notes").fill("Vendor refunded on 26 Nov.");
  await sheet.getByLabel("Notes").blur();
  await expect(sheet.getByText("Notes saved")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("region", { name: "Recovery figures" })).toContainText("€531.20");
  await expect(page.getByRole("button", { name: "Resolved", exact: true })).toContainText("3");
  await page.reload();
  await expect(page.getByRole("region", { name: "Recovery figures" })).toContainText("€531.20");
  await expect(page.getByRole("button", { name: "Duplicate November invoice OW-2211" })).toHaveCount(1);
  await page.getByRole("button", { name: "Duplicate November invoice OW-2211" }).click();
  await expect(page.getByRole("dialog")).toContainText("Recovered");
  // the finding resolves, so the invoice no longer needs review
  await page.goto("/invoices/inv-orbit-resend");
  await expect(page.getByText("All findings are resolved or dismissed.")).toBeVisible();
});

test("11b. one click moves a case to its next stage", async ({ page }) => {
  await page.goto("/disputes");
  const cases = page.getByRole("list", { name: "Cases" });
  await expect(cases.getByText(/^In review/)).toHaveCount(1);
  await page.getByRole("button", { name: "Mark as disputed" }).click();
  await expect(cases.getByText(/^In review/)).toHaveCount(2);
  await expect(cases.getByText(/^Not raised yet/)).toHaveCount(0);
});

test("12. vendor search, filter, sort and detail", async ({ page }) => {
  await page.goto("/vendors?view=table");
  await expect(page.locator("table").first().locator("tbody tr")).toHaveCount(6);
  await page.getByLabel("Search vendors").fill("orb");
  await expect(page.locator("table").first().locator("tbody tr")).toHaveCount(1);
  await expect(page.locator("table").first().locator("tbody")).toContainText("Orbit Workspace");
  await page.getByLabel("Search vendors").fill("");
  await page.getByRole("button", { name: "Filter by category" }).click(); await page.getByRole("option", { name: "Telecom" }).click();
  await expect(page.locator("table").first().locator("tbody tr")).toHaveCount(1);
  await page.getByRole("button", { name: "Filter by category" }).click(); await page.getByRole("option", { name: "All categories" }).click();
  await page.getByRole("button", { name: /^Needs review/ }).click();
  await expect(page.locator("table").first().locator("tbody")).toContainText("Northwind");
  await expect(page.locator("table").first().locator("tbody")).not.toContainText("Lumen");
  await page.getByRole("button", { name: /^All vendors/ }).click();
  await page.getByRole("button", { name: "Sort vendors" }).click(); await page.getByRole("option", { name: "Sort: Price change" }).click();
  await expect(page.locator("table").first().locator("tbody tr").first()).toContainText("Northwind Hosting");
  await page.getByLabel("Search vendors").fill("zzz");
  await expect(page.getByText("No vendor by that name")).toBeVisible();
  await page.getByLabel("Search vendors").fill("northwind");
  await page.locator('a[href="/vendors/v-northwind"]').first().click();
  await expect(page.getByRole("heading", { name: "Northwind Hosting", level: 1 })).toBeVisible();
  await expect(page.getByRole("img", { name: /invoice totals/ })).toBeVisible();
  await page.getByRole("tab", { name: "Analysis" }).click();
  await expect(page.getByText(/Looks like a monthly charge/)).toBeVisible();
  // user-defined expected amount drives a new finding
  await page.getByRole("tab", { name: "Rules & settings" }).click();
  await page.getByRole("button", { name: /What you expect to pay/ }).click();
  await page.getByLabel(/Expected invoice total/).fill("145.20");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Expected amount saved.")).toBeVisible();
  await page.goto("/invoices/inv-northwind-7");
  await expect(page.getByText("Total differs from the amount you expect from this vendor").first()).toBeVisible();
});

test("13. settings can be changed and persist", async ({ page }) => {
  await page.goto("/settings");
  await page.getByRole("button", { name: "Preferred currency" }).click();
  await page.getByRole("option", { name: /\(USD\)/ }).click();
  await page.getByLabel("Name", { exact: true }).fill("Sam Tester");
  await page.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByText("Profile saved.")).toBeVisible();
  await page.getByRole("button", { name: "Checks" }).click();
  await page.getByText("Strict", { exact: true }).click();
  await page.getByRole("button", { name: "Apply changes" }).click();
  await page.getByRole("button", { name: "Reminders" }).click();
  await page.getByRole("switch", { name: "Overdue reviews" }).click();
  await page.reload(); // the open section is kept in the address bar, so this comes back on Reminders
  await page.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: "Profile" }).click();
  await expect(page.getByRole("button", { name: "Preferred currency" })).toContainText("(USD)");
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Sam Tester");
  await page.getByRole("button", { name: "Checks" }).click();
  await expect(page.getByRole("radio", { name: /Strict/ })).toBeChecked();
  await page.getByRole("button", { name: "Reminders" }).click();
  await expect(page.getByRole("switch", { name: "Overdue reviews" })).toHaveAttribute("aria-checked", "false");
  // currency preference only totals matching invoices; nothing is converted
  await page.goto("/dashboard");
  await expect(page.getByRole("region", { name: "Key figures" })).toContainText("€478.56"); // the flagged bills are in euros and are not converted
});

test("13b. sensitivity changes how seriously a price increase is rated", async ({ page }) => {
  await page.goto("/invoices/inv-northwind-7");
  await page.getByRole("button", { name: "Show the evidence" }).first().click(); // the rating sits in the evidence
  await expect(page.getByText("Medium severity")).toBeVisible();
  await page.goto("/settings");
  await page.getByRole("button", { name: "Checks" }).click();
  await page.getByText("Strict", { exact: true }).click();
  await page.getByRole("button", { name: "Apply changes" }).click();
  await page.goto("/invoices/inv-northwind-7");
  await page.getByRole("button", { name: "Show the evidence" }).first().click();
  await expect(page.getByText("High severity")).toBeVisible();
});

test("14. demo data can be cleared and reset", async ({ page }) => {
  await page.goto("/invoices/inv-stackly-4");
  await page.getByRole("button", { name: "Delete invoice" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete invoice" }).click();
  await expect(page).toHaveURL(/\/invoices$/);
  await page.getByLabel("Search invoices").fill("Stackly"); // the register is paginated, so narrow it first
  await expect(page.getByRole("link", { name: "Stackly Software" })).toHaveCount(3); // 4 before, the deleted one is gone

  await page.goto("/settings");
  await page.getByRole("button", { name: "Privacy & data" }).click();
  await page.getByRole("button", { name: "Danger zone" }).click();
  await page.getByRole("button", { name: "Delete all data" }).click();
  // Erasing asks for a backup first; these tests choose to go without one.
  const noBackup = page.getByRole("dialog").getByLabel(/without a backup/); if (await noBackup.count()) await noBackup.check();
  await page.getByRole("dialog").getByLabel("Type DELETE to confirm").fill("DELETE");
  await page.getByRole("dialog").getByRole("button", { name: "Delete everything" }).click();
  await expect(page.getByText("All data deleted.")).toBeVisible();
  await page.goto("/dashboard");
  await expect(page.getByTestId("first-run")).toBeVisible();

  await page.goto("/settings");
  await page.getByRole("button", { name: "Privacy & data" }).click();
  await page.getByRole("button", { name: "Load sample data" }).click();
  await expect(page.getByText("Sample data loaded.")).toBeVisible();
  await page.goto("/dashboard");
  await expect(page.getByRole("region", { name: "Key figures" })).toContainText("€478.56");
  await page.goto("/invoices/inv-stackly-4");
  await expect(page.getByText(/Line total differs/).first()).toBeVisible();
});

test("pasted text and CSV are parsed for real; missing fields trigger a review step", async ({ page }) => {
  await page.goto("/invoices/new");
  await page.getByRole("tab", { name: "Paste text" }).click();
  await page.getByRole("button", { name: "Try a sample bill" }).click();
  await page.getByRole("button", { name: "Check pasted invoice" }).click();
  await expect(page.getByRole("link", { name: /See what we found|Open invoice/ })).toBeVisible({ timeout: 15_000 });
  await page.getByRole("link", { name: /See what we found|Open invoice/ }).click();
  await expect(page.getByRole("heading", { name: /Brightline Telecom.*BT-88105/ })).toBeVisible();
  await expect(page.getByText("No findings")).toBeVisible();

  await page.goto("/invoices/new");
  const csv = "description,quantity,unit_price\nConsulting,10,90.00\n";
  await page.getByLabel("Choose invoice files").setInputFiles({ name: "acme.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  // a single file is checked as soon as it is picked
  await expect(page.getByText(/A few details are unclear/)).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText("Please confirm").first()).toBeVisible();
  await page.getByLabel("Vendor", { exact: true }).fill("Meridian Accounting");
  await page.getByLabel("Invoice number", { exact: true }).fill("MA-400");
  await page.getByLabel("Invoice date", { exact: true }).fill("2026-11-24");
  await page.getByLabel("Due date", { exact: true }).fill("2026-12-15");
  await page.getByLabel(/I checked the highlighted fields/).check();
  await page.getByRole("button", { name: "Check this bill" }).click();
  await page.getByRole("link", { name: /See what we found|Open invoice/ }).click({ timeout: 15_000 });
  // typed "Consulting" doesn't match the "bookkeeping" contract rate, so only the history/arith rules apply
  await expect(page.getByRole("heading", { name: /Meridian Accounting.*MA-400/ })).toBeVisible();
});

test("mobile layout: bottom bar navigates", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto("/dashboard");
  await page.getByRole("main").getByRole("link", { name: /bills to pay/i }).first().click();
  await expect(page.getByRole("heading", { name: "Bills to pay", level: 1 })).toBeVisible();
  // Vendors moved into the profile menu on a phone, so every page stays reachable.
  await page.getByRole("button", { name: "Your profile menu" }).click();
  await page.getByRole("menuitem", { name: "Vendors" }).click();
  await expect(page.getByRole("heading", { name: "Vendors", level: 1 })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

// ---------- security regressions ----------

test("an unreadable PDF is refused instead of showing made-up figures", async ({ page }) => {
  await page.goto("/invoices/new");
  await page.getByLabel("Choose invoice files").setInputFiles(pdf("my-real-invoice.pdf"));
  // a single file is checked as soon as it is picked
  await expect(page.getByText(/could not be opened|can't be read|couldn.t read/i).first()).toBeVisible({ timeout: 15_000 });
  await page.goto("/invoices");
  await expect(page.getByText("Simulated", { exact: true })).toHaveCount(0);
});

test("a file whose contents don't match its extension is refused", async ({ page }) => {
  await page.goto("/invoices/new");
  await page.getByLabel("Choose invoice files").setInputFiles({ name: "invoice.pdf", mimeType: "application/pdf", buffer: Buffer.from("<html><script>alert(1)</script></html>") });
  await expect(page.locator("main [role=alert]")).toContainText("contents don't match");
  await expect(page.getByRole("button", { name: /Read and check \d+ invoice/ })).toHaveCount(0);
});

test("damaged saved data never bricks the app", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("overbill:v1", '{"version":1,"vendors":null}'));
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { name: "Your saved data is damaged" })).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download the damaged data" }).click();
  expect((await download).suggestedFilename()).toBe("overbill-damaged-data.json");
  expect(await page.evaluate(() => localStorage.getItem("overbill:v1"))).toBe('{"version":1,"vendors":null}'); // untouched until the person chooses
});

test("invalid saved records are skipped and the user is told", async ({ page }) => {
  await page.goto("/settings");
  await page.getByRole("button", { name: "Reminders" }).click();
  await page.getByRole("switch", { name: "Overdue reviews" }).click(); // first write persists the state
  await expect.poll(() => page.evaluate(() => localStorage.getItem("overbill:v1"))).not.toBeNull(); // saving is deferred
  await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem("overbill:v1")!);
    s.invoices.push({ id: "evil", total: "<img src=x onerror=alert(1)>" });
    localStorage.setItem("overbill:v1", JSON.stringify(s));
  });
  await page.goto("/dashboard");
  await expect(page.getByText(/1 saved record was invalid and skipped/)).toBeVisible();
  await expect(page.getByRole("region", { name: "Key figures" })).toContainText("Possible overcharges to review");
});

test("distinct non-Latin vendors stay separate vendors", async ({ page }) => {
  const paste = async (vendor: string, number: string) => {
    await page.goto("/invoices/new");
    await page.getByRole("tab", { name: "Paste text" }).click();
    await page.getByLabel("Paste invoice text").fill(`Vendor: ${vendor}\nInvoice #: ${number}\nInvoice date: 2026-11-20\nDue date: 2026-12-20\nCurrency: EUR\nMonthly fee | 1 | 10.00 | 10.00\nTotal: 10.00`);
    await page.getByRole("button", { name: "Check pasted invoice" }).click();
    await expect(page.getByRole("link", { name: /See what we found|Open invoice/ })).toBeVisible({ timeout: 15_000 });
  };
  await paste("株式会社アルファ", "A-1");
  await paste("株式会社ベータ", "A-1");
  await page.goto("/vendors?view=table");
  await expect(page.locator("table").first().locator("tbody tr")).toHaveCount(8);
  await expect(page.locator("table").first().locator("tbody")).toContainText("株式会社アルファ");
  await expect(page.locator("table").first().locator("tbody")).toContainText("株式会社ベータ");
});

test("bidi/invisible characters pasted into an invoice are stripped", async ({ page }) => {
  await page.goto("/invoices/new");
  await page.getByRole("tab", { name: "Paste text" }).click();
  await page.getByLabel("Paste invoice text").fill("Vendor: Acme‮gnirts Ltd\nInvoice #: S-1\nInvoice date: 2026-11-20\nDue date: 2026-12-20\nCurrency: EUR\nItem | 1 | 10.00 | 10.00\nTotal: 10.00");
  await page.getByRole("button", { name: "Check pasted invoice" }).click();
  await page.waitForURL(/\/invoices\/inv-up-/, { timeout: 15_000 }); // a single clean bill opens by itself
  const title = page.getByRole("heading", { level: 1 });
  await expect(title).toContainText("Acmegnirts Ltd"); // the reversing control is gone, so the name reads in order
  await expect(title).toContainText("S-1");
  expect(await title.textContent()).not.toMatch(/[\u202a-\u202e\u2066-\u2069]/);
});

test("an oversized CSV is rejected with a clear message", async ({ page }) => {
  await page.goto("/invoices/new");
  const rows = "description,quantity,unit_price\n" + Array.from({ length: 501 }, () => "Item,1,1.00").join("\n");
  await page.getByLabel("Choose invoice files").setInputFiles({ name: "big.csv", mimeType: "text/csv", buffer: Buffer.from(rows) });
  // a single file is checked as soon as it is picked
  await expect(page.locator("main [role=alert]")).toContainText("more than 500 line items");
});

test("'Delete all data' also blanks the profile", async ({ page }) => {
  await page.goto("/settings");
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Demo User");
  await page.getByRole("button", { name: "Privacy & data" }).click();
  await page.getByRole("button", { name: "Danger zone" }).click();
  await page.getByRole("button", { name: "Delete all data" }).click();
  // Erasing asks for a backup first; these tests choose to go without one.
  const noBackup = page.getByRole("dialog").getByLabel(/without a backup/); if (await noBackup.count()) await noBackup.check();
  await page.getByRole("dialog").getByLabel("Type DELETE to confirm").fill("DELETE");
  await page.getByRole("dialog").getByRole("button", { name: "Delete everything" }).click();
  await page.getByRole("button", { name: "Profile", exact: true }).click();
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("");
  await expect(page.getByLabel("Email")).toHaveValue("");
  await page.reload();
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("");
});

test("privacy copy states that extracted fields are stored unencrypted", async ({ page }) => {
  await page.goto("/settings");
  await page.getByRole("button", { name: "Privacy & data" }).click();
  await expect(page.getByText(/unencrypted|not encrypted/).filter({ visible: true }).first()).toBeVisible();
  await page.goto("/invoices/new");
  await expect(page.getByText(/unencrypted/).first()).toBeVisible();
});

test("security headers are sent, the framework isn't advertised, and the CSP doesn't break any page", async ({ page, request }) => {
  const res = await request.get("/dashboard");
  const h = res.headers();
  expect(h["content-security-policy"]).toContain("object-src 'none'");
  expect(h["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(h["content-security-policy"]).toContain("connect-src 'self'");
  expect(h["x-frame-options"]).toBe("DENY");
  expect(h["x-content-type-options"]).toBe("nosniff");
  expect(h["referrer-policy"]).toBe("no-referrer");
  expect(h["x-powered-by"]).toBeUndefined();

  const violations: string[] = [];
  page.on("console", (m) => { if (/content security policy/i.test(m.text())) violations.push(m.text()); });
  page.on("pageerror", (e) => violations.push(String(e)));
  for (const url of ["/dashboard", "/invoices", "/invoices/inv-orbit-resend", "/invoices/new", "/vendors", "/vendors/v-orbit", "/disputes", "/settings"]) {
    await page.goto(url);
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  }
  expect(violations).toEqual([]);
});

test("pending credit is not counted as received money or as a paid-out case", async ({ page }) => {
  await page.goto("/disputes");
  const figures = page.getByRole("region", { name: "Recovery figures" });
  await expect(figures).toContainText("€192.40");
  await expect(figures).toContainText("€25.00 in credit issued, not yet applied");
  await expect(figures).toContainText("2 of 3 closed cases paid out");
  await expect(figures).toContainText("1 credit pending, not counted");
  // Home no longer carries the recovery figures; the Recovery page above is where received and pending money is told apart.
});

const PASSWORD = "correct horse battery";
/** Sign up needs a long password, typed twice, and the no-recovery box. */
async function securePassword(page: Page) {
  await page.route("**/api/breach*", (r) => r.fulfill({ body: "" })); // tests never depend on the outside list
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
}

// ---------- landing + log in / sign up ----------

test("home page offers log in and sign up, and sign up saves a local profile", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("overcharge");
  await expect(page.getByRole("link", { name: "Log in" }).first()).toBeVisible();
  await page.getByRole("link", { name: "Sign up" }).first().click();
  await expect(page).toHaveURL(/\/sign-up/);
  await page.getByLabel("Email").fill("sam@example.com");
  await securePassword(page);
  await page.getByRole("button", { name: "Sign up", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Use sample data" }).click();
  await expect(page).toHaveURL(/\/dashboard/);
  // Nothing sensitive is saved, so no lock: opening the app again does not ask for the password.
  await page.goto("/settings");
  await expect(page.getByTestId("unlock-screen")).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("overbill:vault"))).toBeNull();
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("sam");
});

test("log in checks the email and never adopts a typed password", async ({ page }) => {
  await page.goto("/log-in");
  await page.getByLabel("Email").fill("nobody@example.com");
  await page.getByLabel("Password").fill("demo-pass");
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await expect(page.getByText("Email or password is incorrect")).toBeVisible();
  await page.getByLabel("Email").fill("demo@overbill.example");
  await page.getByRole("button", { name: "Log in", exact: true }).click();
  await expect(page.getByText("Email or password is incorrect")).toBeVisible();
  await expect(page).toHaveURL(/\/log-in/);
});

// ---------- public pages, backup and restore ----------

test("public pages load and are linked from the home page footer", async ({ page }) => {
  await page.goto("/");
  for (const [name, heading] of [["Help", "Help"], ["Your data", "Settings"], ["Privacy", "Privacy"], ["Terms", "Terms"]] as const) {
    await page.goto("/");
    await page.getByRole("navigation", { name: "Footer" }).getByRole("link", { name }).click();
    await expect(page.getByRole("heading", { name: heading, level: 1 })).toBeVisible({ timeout: 20_000 }); // first visit compiles the page in dev
  }
  await page.goto("/privacy");
  await expect(page.getByText("not encrypted").first()).toBeVisible();
});

async function openData(page: Page) {
  await page.goto("/settings?tab=privacy");
  await page.getByRole("button", { name: /Restore from a backup or export a CSV/ }).click();
}

test("a backup can be downloaded, the data erased, then restored", async ({ page }) => {
  await openData(page);
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download backup" }).click().then(() => page.getByRole("button", { name: "Download anyway" }).click())]);
  const path = await download.path();
  await page.getByRole("button", { name: "Danger zone" }).click();
  await page.getByRole("button", { name: "Delete all data" }).click();
  // Erasing asks for a backup first; these tests choose to go without one.
  const noBackup = page.getByRole("dialog").getByLabel(/without a backup/); if (await noBackup.count()) await noBackup.check();
  await page.getByRole("dialog").getByLabel("Type DELETE to confirm").fill("DELETE");
  await page.getByRole("dialog").getByRole("button", { name: "Delete everything" }).click();
  await expect(page.getByText("All data deleted.")).toBeVisible();
  await expect(page.getByText(/Right now: 0 invoices/)).toBeVisible();
  await page.getByLabel("Choose backup file").setInputFiles(path);
  await expect(page.getByRole("dialog").getByRole("heading", { name: "Replace your data with this backup?" })).toBeVisible();
  await page.getByRole("dialog").getByRole("button", { name: "Replace my data" }).click();
  await expect(page.getByText("Backup restored.")).toBeVisible();
  await expect(page.getByText(/Right now: 34 invoices/)).toBeVisible();
});

test("a file that is not a backup is refused and nothing changes", async ({ page }) => {
  await openData(page);
  await page.getByLabel("Choose backup file").setInputFiles({ name: "x.json", mimeType: "application/json", buffer: Buffer.from('{"hello":1}') });
  await expect(page.getByText("not an Overbill backup")).toBeVisible();
  await expect(page.getByText(/Right now: 34 invoices/)).toBeVisible();
});

test("one tap on the sample opens a real audit: exact amount first, next steps below the findings", async ({ page }) => {
  await page.goto("/demo?to=top");
  await expect(page).toHaveURL(/\/invoices\/inv-/);
  await expect(page.getByRole("heading", { name: "Findings" })).toBeVisible();
  const steps = page.getByTestId("next-steps");
  await expect(page.getByTestId("headline-catch").getByRole("button", { name: /^Ask for .* back$/ })).toBeVisible();
  await expect(steps.getByRole("link", { name: "Protect it with the lock" })).toBeVisible();
  const findings = await page.locator("#findings-h").boundingBox();
  const next = await steps.boundingBox();
  expect(next!.y).toBeGreaterThan(findings!.y);
});

test("sample data link loads the dashboard", async ({ page }) => {
  await page.goto("/demo");
  await expect(page).toHaveURL(/\/dashboard/);
});

test("the sample-data banner asks for sign-up only once the visitor has a result of their own, and sign-up still works", async ({ page }) => {
  await page.goto("/dashboard");
  await expect(page.getByRole("link", { name: "Sign up to save your own" })).toHaveCount(0); // not before they have seen a result
  await page.goto("/sign-up");
  await expect(page).toHaveURL(/\/sign-up/, { timeout: 20_000 });
  await page.getByLabel("Email").fill("sam@example.com");
  await securePassword(page);
  await page.getByRole("button", { name: "Sign up", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Use sample data" }).click();
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 20_000 });
  await expect(page.getByRole("link", { name: "Sign up to save your own" })).toHaveCount(0);
});

/** Google sign-in only shows when a client ID is set, in the environment or in .env.local. */
function googleConfigured() {
  if (process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID) return true;
  try { return /^NEXT_PUBLIC_GOOGLE_CLIENT_ID=\S+/m.test(readFileSync(".env.local", "utf8")); } catch { return false; }
}

test("only Google is offered for social sign-in, and only when it is configured", async ({ page }) => {
  await page.goto("/log-in");
  await expect(page.getByRole("button", { name: /Google/ })).toHaveCount(googleConfigured() ? 1 : 0);
  await expect(page.getByRole("button", { name: /Facebook|Apple/ })).toHaveCount(0);
});

// ---------- profile picture ----------

const PNG_1X1 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

test("the profile picture dialog: initials first, then upload, save and remove", async ({ page }) => {
  await page.goto("/settings");
  await page.getByRole("button", { name: "Your profile menu" }).click();
  await page.getByRole("menuitem", { name: /Change profile picture/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Change your profile picture" })).toBeVisible();
  await expect(dialog.getByText("DU", { exact: true })).toBeVisible(); // Demo User, no picture yet
  await expect(dialog.getByRole("button", { name: "Save" })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: "Remove picture" })).toBeDisabled();
  await dialog.getByLabel("Upload picture file").setInputFiles({ name: "me.png", mimeType: "image/png", buffer: PNG_1X1 });
  await expect(dialog.getByRole("button", { name: "Save" })).toBeEnabled();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("img", { name: /profile picture/ }).locator("img").first()).toBeVisible();
  await page.getByRole("button", { name: "Your profile menu" }).click();
  await page.getByRole("menuitem", { name: /Change profile picture/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Remove picture" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await page.reload();
  await expect(page.getByRole("img", { name: /profile picture/ }).getByText("DU", { exact: true }).first()).toBeVisible();
});

test("log in never shows whether an email is saved here", async ({ page }) => {
  await page.goto("/log-in");
  await page.getByLabel("Email").fill("demo@overbill.example");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Log in");
  await expect(page.getByRole("img", { name: /profile picture/ })).toHaveCount(0);
});

test("a file that is not an image is refused in the picture dialog", async ({ page }) => {
  await page.goto("/settings");
  await page.getByRole("button", { name: "Your profile menu" }).click();
  await page.getByRole("menuitem", { name: /Change profile picture/ }).click();
  await page.getByRole("dialog").getByLabel("Upload picture file").setInputFiles({ name: "x.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
  await expect(page.getByText("Choose a PNG, JPG or WebP image.")).toBeVisible();
});

test("the profile picture sits at the top right and opens a menu", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Your profile menu" }).click();
  const menu = page.getByRole("menu", { name: "Your profile" });
  await expect(menu.getByText("Demo User")).toBeVisible();
  await menu.getByRole("menuitem", { name: "Change profile picture" }).click();
  await expect(page.getByRole("dialog").getByRole("heading", { name: "Change your profile picture" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Your profile menu" }).click();
  await page.getByRole("menuitem", { name: "Settings" }).click();
  await expect(page).toHaveURL(/\/settings/, { timeout: 20_000 });
});

test("quick search in the top bar opens the matching invoices", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/dashboard");
  await page.getByLabel("Quick search").fill("Stackly");
  await page.keyboard.press("Enter"); // opens search with the word already in it
  await page.getByRole("button", { name: "Search bills for “Stackly”" }).click();
  await expect(page).toHaveURL(/\/invoices$/, { timeout: 20_000 }); // search text is kept out of the address bar
  await expect(page.getByLabel("Search invoices")).toHaveValue("Stackly");
});

test("a signed-in person can load sample data from Settings, with a warning if they have their own invoices", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  // sign up and start empty
  await page.goto("/sign-up");
  await page.getByLabel("Email").fill("sam@example.com");
  await securePassword(page);
  await page.getByRole("button", { name: "Sign up", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Start empty" }).click();
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 20_000 });
  await expect(page.getByRole("link", { name: "Try sample data" })).toBeVisible();
  await page.getByRole("button", { name: "Your profile menu" }).click();
  await page.getByRole("menuitem", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Privacy & data" }).click();
  await page.getByRole("button", { name: "Load sample data" }).click();
  await expect(page.getByText("Sample data loaded.")).toBeVisible();
  await page.getByRole("link", { name: "Home" }).first().click();
  await expect(page.getByTestId("plain-summary")).toContainText("5 of 34 bills to check");
});

test("signing up asks about sample data instead of showing it; starting empty keeps the profile", async ({ page }) => {
  await page.goto("/sign-up");
  await page.getByLabel("Email").fill("sam@example.com");
  await securePassword(page);
  await page.getByRole("button", { name: "Sign up", exact: true }).click();
  await expect(page.getByRole("dialog").getByRole("heading", { name: "Start with sample data?" })).toBeVisible();
  await expect(page).toHaveURL(/\/sign-up/); // nothing happens until they choose
  await page.getByRole("dialog").getByRole("button", { name: "Start empty" }).click();
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 20_000 });
  await expect(page.getByRole("link", { name: "Try sample data" })).toBeVisible();
  await page.goto("/settings");
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("sam");
});

test("sample data can be removed from the banner, and loaded again from Settings", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/dashboard");
  await page.getByTestId("demo-banner").getByRole("button", { name: "Options" }).click();
  await page.getByTestId("demo-banner").getByRole("button", { name: "Remove sample data" }).click();
  await expect(page.getByTestId("demo-banner")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Try sample data" })).toBeVisible();
  await page.goto("/disputes"); // the sample recovery cases go too
  await expect(page.getByText("Nothing to recover yet")).toBeVisible();
  await expect(page.getByText("Duplicate November invoice OW-2211")).toHaveCount(0);
  await page.goto("/settings?tab=privacy");
  await page.getByRole("button", { name: "Load sample data" }).click();
  await expect(page.getByRole("region", { name: "Sample data" }).getByRole("button", { name: "Remove sample data" })).toBeVisible();
  await page.goto("/dashboard");
  await expect(page.getByTestId("demo-banner")).toBeVisible();
});

test("/demo asks before replacing data the person created", async ({ page }) => {
  await page.goto("/invoices/new");
  await page.getByRole("tab", { name: "Paste text" }).click();
  await page.locator("#paste").fill(bill({ vendor: "Own Vendor", number: "OW-1", lines: ["Paper | 2 | 10.00"], subtotal: "20.00", tax: "4.20", total: "24.20" }));
  await page.getByRole("button", { name: "Check pasted invoice" }).click();
  await expect(page.getByRole("link", { name: /See what we found|Open invoice/ })).toBeVisible({ timeout: 15_000 });
  await page.goto("/demo");
  await expect(page.getByRole("heading", { name: "Replace your data with sample data?" })).toBeVisible({ timeout: 20_000 });
  await expect(page).toHaveURL(/\/demo/); // nothing was replaced by just opening the link
  await page.getByRole("link", { name: "Keep my data" }).click();
  await page.goto("/invoices");
  await expect(page.getByText("35", { exact: true }).first()).toBeVisible();
});

test("recovery case timeline: contact, reply, promise, credit applied and refund received stay distinct", async ({ page }) => {
  await page.goto("/disputes");
  await page.getByRole("button", { name: "Duplicate November invoice OW-2211" }).click();
  const sheet = page.getByRole("dialog");
  await sheet.getByText("History and more").click();
  await expect(sheet.getByRole("region", { name: "Amounts" })).toContainText("Nothing yet");
  await expect(sheet.getByRole("region", { name: "Next action" })).toBeVisible();

  const record = async (kind: string, fields: Record<string, string>) => {
    const pick = sheet.getByRole("button", { name: kind });
    if (!(await pick.isVisible())) await sheet.getByRole("button", { name: "More choices" }).click();
    if ((await pick.getAttribute("aria-pressed")) !== "true") await pick.click(); // the usual next update is already chosen
    for (const [label, value] of Object.entries(fields)) await sheet.getByLabel(label).fill(value);
    await sheet.getByRole("button", { name: "Save to timeline" }).click();
  };
  await expect(sheet.getByRole("button", { name: "Save to timeline" })).toHaveCount(0); // no form until a button is pressed
  await record("I contacted them", { "How and what you asked (optional)": "Emailed billing" });
  await record("They replied", { "What the vendor said": "We will credit you" });
  await record("They promised money", { "Amount (EUR): total the vendor agreed to": "100" });
  await expect(sheet.getByRole("region", { name: "Amounts" })).toContainText("€100.00");
  await record("Credit applied", { "Amount (EUR)": "40" });
  const amounts = sheet.getByRole("region", { name: "Amounts" });
  await expect(amounts).toContainText("Still to come: €60.00");
  await expect(amounts.locator("div", { hasText: "Credit applied" }).first()).toContainText("€40.00");
  await record("Money received", { "Amount (EUR)": "60" });
  // The vendor promised 100 of a 338.80 claim and it all arrived, so the case stays open for the rest of the claim.
  await expect(sheet.getByRole("region", { name: "Next action" })).toContainText("Ask the vendor about 238.80 still claimed");
  const timeline = sheet.getByRole("region", { name: "Timeline" });
  for (const t of ["You contacted the vendor", "Vendor replied", "Vendor promised a refund or credit", "Credit applied to your account", "Money received"]) await expect(timeline).toContainText(t);
  await page.reload();
  await page.waitForFunction(() => document.documentElement.dataset.hydrated === "1"); // a click before hydration does nothing
  await page.waitForLoadState("networkidle");
  // Saved data replaces the seed just after load: wait until the case has settled in its saved stage.
  await expect(page.getByRole("button", { name: "Duplicate November invoice OW-2211" })).toHaveCount(1);
  await page.getByRole("list", { name: "Cases" }).getByRole("button", { name: "Duplicate November invoice OW-2211" }).click();
  await page.getByRole("dialog").getByText("History and more").click();
  await expect(page.getByRole("dialog").getByRole("region", { name: "Timeline" })).toContainText("Money received");
});

test("a finding can only have one recovery case, and the invoice links to it", async ({ page }) => {
  await page.goto("/invoices/inv-orbit-resend");
  await page.getByRole("button", { name: "Show the evidence" }).first().click();
  await expect(page.getByRole("link", { name: /Open case/ }).first()).toBeVisible();
  await page.getByRole("link", { name: /Open case/ }).first().click(); // Playwright waits for the panel to stop moving before it clicks
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Duplicate November invoice OW-2211" })).toHaveCount(1);
});

test("the case timeline fits a phone without sideways scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 700 });
  await page.goto("/disputes");
  await page.getByRole("button", { name: "Duplicate November invoice OW-2211" }).click();
  const sheet = page.getByRole("dialog");
  await sheet.getByRole("button", { name: "More choices" }).click();
  await sheet.getByRole("button", { name: "They promised money" }).click();
  await sheet.getByText("History and more").click();
  const overflow = await sheet.evaluate((el) => el.scrollWidth > el.clientWidth + 1);
  expect(overflow).toBe(false);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
});

test("a credit note is matched to a bill, only counts once the user confirms it, and stays out of spend", async ({ page }) => {
  await page.goto("/dashboard");
  const figures = async () => ((await page.getByRole("region", { name: "Key figures" }).textContent()) ?? "").replace(/\s+/g, " ").trim();
  // The figures count up on arrival: read them only once two reads agree.
  const settled = async () => { let last = ""; await expect.poll(async () => { const now = await figures(), same = now === last; last = now; return same; }, { intervals: [700] }).toBe(true); return last; };
  const spendBefore = await settled();

  // Add a credit note by pasting its text.
  await page.goto("/invoices/new");
  await page.getByRole("tab", { name: "Paste text" }).click();
  await page.getByLabel("Paste invoice text").fill("Document type: Credit note\nVendor: Brightline Telecom\nInvoice #: CN-9001\nInvoice date: 2026-11-20\nDue date: 2026-11-20\nCurrency: EUR\nTax rate: 21%\nCredit for network fee | 1 | 7.50 | 7.50\nSubtotal: 7.50\nTax: 1.58\nTotal: 9.08");
  await page.getByRole("button", { name: "Check pasted invoice" }).click();
  await page.getByRole("link", { name: /See what we found|Open invoice/ }).click();

  // It starts unmatched, with the full amount unaccounted for: issued is not received.
  await expect(page.getByRole("heading", { name: "Where this credit stands" })).toBeVisible();
  await expect(page.getByText("Not matched to a bill").first()).toBeVisible();
  await expect(page.getByText("A credit note being issued does not mean you got the money")).toBeVisible();

  // It appears in the credit notes list as something to resolve (Home no longer carries reminders).
  await page.goto("/dashboard");
  expect(await settled()).toBe(spendBefore); // not counted in the figures
  await page.goto("/invoices?status=credits");
  await expect(page.getByRole("status").filter({ hasText: "1 credit note needs you" })).toBeVisible();
  await page.getByRole("link", { name: /Brightline Telecom/ }).first().click();

  // Link it to a bill: this only records the relationship.
  await page.getByRole("button", { name: "Link to this bill" }).click();
  await expect(page.getByRole("button", { name: "Unlink" })).toBeVisible();
  await expect(page.getByText("Waiting: not confirmed applied or refunded").first()).toBeVisible();

  // Settling needs the explicit confirmation and evidence.
  await page.getByText("Refunded to me").click();
  const record = page.getByRole("button", { name: /Record confirmed refund/ });
  await expect(record).toBeDisabled();
  await page.getByLabel(/I checked my statement/).check();
  await page.getByLabel("Amount (EUR)").fill("5.00");
  await record.click();
  await expect(page.getByRole("alert").filter({ hasText: "evidence" })).toBeVisible(); // no reference yet
  await page.getByLabel("Evidence reference").fill("RF-2026-11");
  await record.click();
  await expect(page.getByText("Partly settled").first()).toBeVisible();
  await expect(page.getByText("€4.08").first()).toBeVisible(); // still unaccounted for
  await expect(page.getByText("Evidence: RF-2026-11")).toBeVisible();

  // A mistake is reversed, not erased.
  await page.getByRole("button", { name: /Entered by mistake/ }).click();
  await page.getByLabel("Why are you reversing this?").fill("Wrong amount");
  await page.getByRole("button", { name: "Reverse this entry" }).click();
  await expect(page.getByText("Reversed: Wrong amount")).toBeVisible();
  await expect(page.getByText("Evidence: RF-2026-11")).toBeVisible(); // original still in the history
  await expect(page.getByText("Waiting: not confirmed applied or refunded").first()).toBeVisible();
});

test("a messy pasted bill is read, confirmed and checked instead of rejected", async ({ page }) => {
  await page.goto("/invoices/new");
  await page.getByRole("tab", { name: "Paste text" }).click();
  await page.getByRole("button", { name: "A note to myself" }).click();
  await page.getByRole("button", { name: "Check pasted invoice" }).click();
  await expect(page.getByText("What Overbill read")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("button", { name: /^Check this bill/ })).toBeVisible();
  const closed = page.getByRole("button", { name: /^Edit line \d+/ });
  while (await closed.count()) await closed.first().click(); // clean lines are one row until opened
  await expect.poll(() => page.getByRole("textbox", { name: /Line \d+ description/ }).evaluateAll((els) => els.map((el) => (el as HTMLInputElement).value).join(" "))).toContain("backup addon");
  await page.getByRole("checkbox", { name: /I checked/ }).check();
  await page.getByRole("button", { name: "Check this bill" }).click();
  await page.waitForURL(/\/invoices\/inv-up-/, { timeout: 15_000 }); // the first clean bill opens by itself
});

test("a medical bill is highlighted, always confirmed, and held out of the clear-to-pay list", async ({ page }) => {
  await page.goto("/invoices/new");
  await page.getByRole("tab", { name: "Paste text" }).click();
  await page.locator("#paste").fill("City Hospital\nPatient: J Doe\nInvoice no: H-2291 date 03-11-2026\nConsultation 120,00\nX-ray 80,00\nTotal due 200,00");
  await page.getByRole("button", { name: "Check pasted invoice" }).click();
  await expect(page.getByText("This looks like a medical bill")).toBeVisible({ timeout: 15_000 });
  await page.getByRole("checkbox", { name: /I checked/ }).check();
  // Nothing is filled in for a medical bill: the currency and due date it does not state come from the person.
  await expect(page.getByTestId("medical-missing")).toContainText("currency, due date");
  await expect(page.getByRole("button", { name: "Check this bill" })).toBeDisabled();
  await page.getByRole("checkbox", { name: /please confirm/ }).click();
  await page.locator("#rv-due").fill("2026-12-03");
  await page.getByRole("button", { name: "Check this bill" }).click();
  await page.waitForURL(/\/invoices\/inv-up-/); // the first clean bill opens by itself
  await expect(page.getByText("Medical bill: take extra care")).toBeVisible();
  await page.goto("/pay-run");
  await expect(page.getByText(/Medical bill, wai/)).toBeVisible(); // held until its checks are done
});

test("a bank statement without a header row can be pasted", async ({ page }) => {
  await page.goto("/payments");
  await page.getByText("Or paste rows from your bank").click();
  await page.locator("#stmt-paste").fill("03/11/2026   NORTHWIND HOSTING   -166.98\n10/11/2026   NORTHWIND HOSTING   -166.98");
  await page.getByRole("button", { name: "Check pasted rows" }).click();
  // One Amount column never says which sign is money out, so Overbill asks (and suggests the likely answer).
  await page.getByRole("button", { name: /Negative amounts are payments/ }).click();
  await expect(page.getByRole("region", { name: "Results" })).toContainText("Checked 2 payments");
});

test("pasting shows what Overbill understood, live, and a starter example fills the box", async ({ page }) => {
  await page.goto("/invoices/new?example=2");
  await expect(page.locator("#paste")).toHaveValue(/ENERGIE NV/);
  await expect(page.getByLabel("What Overbill understood")).toContainText("2026-8812");
  await page.locator("#paste").fill("hello there");
  await expect(page.getByText(/Not understood yet/)).toBeVisible();
});

test("the pay run shows what is due and when, and a vendor shows its scorecard", async ({ page }) => {
  await page.goto("/pay-run");
  await expect(page.getByTestId("cash-flow")).toContainText("What is due, and when");
  await expect(page.getByTestId("cash-flow")).toContainText("Overdue");
  await page.goto("/vendors/v-brightline");
  await expect(page.getByLabel("Vendor scorecard")).toContainText("not confirmed errors");
});

test("after the fields are confirmed, a bill with nothing wrong is not left on Review needed", async ({ page }) => {
  await page.goto("/invoices/new");
  await page.getByRole("tab", { name: "Paste text" }).click();
  await page.locator("#paste").fill("Corner Bakery\nReceipt 2291\n12 Nov 2026\nTotal due: 12.70");
  await page.getByRole("button", { name: "Check pasted invoice" }).click();
  await expect(page.getByText("What Overbill read")).toBeVisible({ timeout: 15_000 });
  await page.getByRole("checkbox", { name: /I checked/ }).check();
  await page.getByRole("button", { name: "Check this bill" }).click();
  await page.waitForURL(/\/invoices\/inv-up-/, { timeout: 15_000 }); // a single clean bill opens by itself
  await expect(page.getByRole("heading", { name: /Corner Bakery/, level: 1 })).toBeVisible();
  await expect(page.getByText("Review needed")).toHaveCount(0);
  await expect(page.getByText("No findings")).toBeVisible();
});

test("forensic mode shows telemetry, runs the red team and verifies its own receipt", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto("/invoices/inv-northwind-7?proof=1"); // the link shows the checks even with the switch off
  const telemetry = page.getByRole("region", { name: "Forensic telemetry" });
  await expect(telemetry).toBeVisible();
  await telemetry.getByRole("button", { name: "Run attacks" }).click();
  await expect(telemetry.getByText(/Caught \d+ of \d+/)).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent("download"), telemetry.getByRole("button", { name: "Download receipt" }).click()]);
  await telemetry.getByLabel("Verify a saved receipt").setInputFiles(await download.path());
  await expect(telemetry.getByText("Verified: the audit replays identically.")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await telemetry.screenshot({ path: "test-results/telemetry-375.png" });
  expect(errors).toEqual([]);
});

test("what-if sandbox applies and the escalation letter cites evidence", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto("/invoices/inv-northwind-7");
  await page.getByText("More details").click();
  await page.getByRole("button", { name: /What-if sandbox/ }).click();
  await page.getByRole("button", { name: "Open the sandbox" }).click();
  await page.getByLabel("Unit price").first().fill("120");
  await expect(page.getByText(/Findings: \d+ → \d+/)).toBeVisible();
  await expect(page.getByText(/Would clear/)).toBeVisible();
  await page.getByRole("button", { name: /Escalation and chargeback letters/ }).click();
  await page.getByRole("button", { name: "Draft a letter" }).click();
  await page.getByLabel("Route").selectOption("card");
  await expect(page.getByLabel("Letter draft")).toHaveValue(/\[E1\]/);
  await page.getByRole("button", { name: /Contract, bill and usage match/ }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await page.getByRole("button", { name: "Apply to ledger" }).click();
  await expect(page.getByText(/Applied\. The original figures are kept/)).toBeVisible();
  await page.reload();
  await page.waitForFunction(() => document.documentElement.dataset.hydrated === "1"); // a click before this is undone by hydration
  await page.getByText("More details").click();
  await expect(page.getByText("€145.20").first()).toBeVisible();
  expect(errors).toEqual([]);
});

test("a ZIP of invoices and an email with a billing table are read on the upload page", async ({ page }) => {
  await page.goto("/invoices/new");
  const html = "<p>Invoice number: ZZ-77</p><p>Invoice date: 2026-11-01</p><p>Due date: 2026-12-01</p><p>Currency: EUR</p><table><tr><th>Description</th><th>Qty</th><th>Unit price</th><th>Amount</th></tr><tr><td>Hosting</td><td>2</td><td>10.00</td><td>20.00</td></tr><tr><td>Total</td><td>20.00</td></tr></table>";
  await page.getByLabel("Choose invoice files").setInputFiles({ name: "mail.eml", mimeType: "message/rfc822", buffer: Buffer.from(`From: "Zed Hosting" <bill@zed.test>\r\nSubject: Invoice\r\nContent-Type: text/html; charset=utf-8\r\n\r\n${html}`) });
  // a single file is checked as soon as it is picked
  await expect(page.getByText(/confirm/i).first()).toBeVisible({ timeout: 20_000 });
  await expect(page.locator("#rv-date")).toHaveValue("2026-11-01");
  // a stored (uncompressed) one-file ZIP holding a CSV
  const zip = await page.evaluate(() => {
    const body = new TextEncoder().encode("description,quantity,unit_price\nPaper,2,10.00\n"), name = new TextEncoder().encode("in-zip.csv");
    let c = 0xffffffff;
    for (const b of body) { c ^= b; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; }
    c = (c ^ 0xffffffff) >>> 0;
    const out = new Uint8Array(30 + name.length + body.length + 46 + name.length + 22), v = new DataView(out.buffer);
    v.setUint32(0, 0x04034b50, true); v.setUint32(14, c, true); v.setUint32(18, body.length, true); v.setUint32(22, body.length, true); v.setUint16(26, name.length, true); out.set(name, 30); out.set(body, 30 + name.length);
    const d = 30 + name.length + body.length;
    v.setUint32(d, 0x02014b50, true); v.setUint32(d + 16, c, true); v.setUint32(d + 20, body.length, true); v.setUint32(d + 24, body.length, true); v.setUint16(d + 28, name.length, true); out.set(name, d + 46);
    const e = d + 46 + name.length;
    v.setUint32(e, 0x06054b50, true); v.setUint16(e + 10, 1, true); v.setUint32(e + 12, 46 + name.length, true); v.setUint32(e + 16, d, true);
    return Array.from(out);
  });
  await page.getByLabel("Choose invoice files").setInputFiles({ name: "bundle.zip", mimeType: "application/zip", buffer: Buffer.from(zip) });
  await expect(page.getByText("in-zip.csv").first()).toBeVisible();
  await expect(page.getByText(/1 file unpacked on this device/)).toBeVisible();
});

test("a counter-offer is weighed against escalating, and the new invoice panels fit a phone", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto("/invoices/inv-northwind-7");
  await page.getByText("More details").click(); // the tools sit under it
  for (const [section, open] of [["What-if sandbox", "Open the sandbox"], ["Escalation and chargeback letters", "Draft a letter"], ["Contract, bill and usage match", ""]]) {
    await page.getByRole("button", { name: new RegExp(section) }).click();
    if (open) await page.getByRole("button", { name: open }).click();
  }
  await page.getByLabel(/Usage log rows/).fill("2026-11, Managed hosting, 0");
  // the sections are still growing: a click during that can start on the button and end elsewhere
  await page.waitForFunction(() => new Promise<boolean>((done) => { const h = document.documentElement.scrollHeight; setTimeout(() => done(document.documentElement.scrollHeight === h), 400); }));
  await page.getByRole("button", { name: "Save usage rows" }).click();
  await expect(page.getByText(/delivery log shows 0/).locator("visible=true").first()).toBeVisible();
  await page.screenshot({ path: "test-results/invoice-panels-375.png", fullPage: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await page.goto("/disputes");
  await page.goto("/disputes?case=" + encodeURIComponent(await page.evaluate(() => JSON.parse(localStorage.getItem("overbill:v1")!).recovery.find((r: { status: string }) => !["recovered", "dismissed"].includes(r.status)).id)));
  await page.getByRole("dialog").getByText("History and more").click();
  await page.getByText("Should I take the offer?").click();
  await page.getByLabel(/^Offer \(/).fill("1,00");
  await expect(page.getByText("Accept the offer now")).toBeVisible();
  await expect(page.getByText(/\(best\)/)).toBeVisible();
  await page.getByText("Should I take the offer?").scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/settlement-375.png" });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  expect(errors).toEqual([]);
});

test("an example chip catches something in one tap and stays out of your own bills", async ({ page }) => {
  await page.goto("/invoices/new?example=3&run=1");
  await page.waitForURL(/\/invoices\/inv-up-/, { timeout: 20_000 });
  await expect(page.getByTestId("headline-catch")).toContainText("Possibly overcharged by");
  await expect(page.getByText("Demo invoice with a fictional vendor and amounts.")).toBeAttached();
});

test("price lock: a locked price catches next month's rise, with the note in Dutch", async ({ page }) => {
  const month = async (number: string, date: string, price: number) => {
    await page.goto("/invoices/new");
    await page.getByRole("tab", { name: "Paste text" }).click();
    await page.locator("#paste").fill(`Factuur nr: ${number}\nVendor: Kantoor Groen BV\nInvoice #: ${number}\nInvoice date: ${date}\nDue date: 2026-12-30\nCurrency: EUR\nTax rate: 21%\nHuur werkplek | 1 | ${price}.00\nSubtotal: ${price}.00\nTax: ${(price * 0.21).toFixed(2)}\nTotal: ${(price * 1.21).toFixed(2)}`);
    await page.getByRole("button", { name: "Check pasted invoice" }).click();
    const link = page.getByRole("link", { name: /See what we found|Open invoice/ });
    if ((await Promise.race([page.waitForURL(/invoices\/inv-up/).then(() => "auto"), link.waitFor().then(() => "link")])) === "link") await link.click();
    await page.waitForURL(/invoices\/inv-up/);
  };
  await month("KG-1", "2026-10-01", 100);
  await page.getByRole("button", { name: "Lock 1 price" }).click();
  await month("KG-2", "2026-11-01", 120);
  await expect(page.getByTestId("headline-catch")).toContainText("€24.20");
  await page.getByTestId("headline-catch").getByRole("button", { name: /^Ask for .* back$/ }).click();
  const note = page.getByRole("dialog").getByRole("textbox", { name: "Draft note" });
  await expect(note).toHaveValue(/^Onderwerp: Vraag over factuur KG-2/);
  await page.getByRole("button", { name: /Change tone, language/ }).click();
  await page.getByRole("radio", { name: "English" }).click();
  await expect(note).toHaveValue(/^Subject: /);
});

test("the sample overcharged CSV downloads, uploads and is flagged", async ({ page }) => {
  await page.goto("/invoices/new");
  await page.getByText("Using a spreadsheet (CSV)?").click();
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download a sample overcharged CSV" }).click()]);
  await page.getByLabel("Choose invoice files").setInputFiles({ name: download.suggestedFilename(), mimeType: "text/csv", buffer: readFileSync(await download.path()) });
  await page.getByText("See what we found").first().click({ timeout: 30_000 });
  await expect(page.getByText(/Paper invoice \/ payment surcharge/).first()).toBeVisible();
  await expect(page.getByText(/Wi-Fi access points/).first()).toBeVisible();
});
