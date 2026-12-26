import { expect, test } from "@playwright/test";

import type { Page } from "@playwright/test";

// Runs only with support on: QUICKBEN_SUPPORT=1. Emails stay in memory.
test.skip(process.env.QUICKBEN_SUPPORT !== "1", "needs QUICKBEN_SUPPORT=1");

/** A message waits some seconds before it leaves, to undo it. */
const leaves = { timeout: 15_000 };

const lane = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const card = (page: Page, name: string) => page.getByRole("article", { name: new RegExp(name) });

test("staff moves a case with the mouse and answers it", async ({ page }) => {
  await page.goto("/admin/support");
  await expect(page.getByRole("heading", { level: 1, name: "Support" })).toBeVisible();

  const target = await lane(page, "In progress").boundingBox();
  const start = await card(page, "Tim Berners-Lee").boundingBox();
  if (!target || !start) throw new Error("The board is not visible");
  await page.mouse.move(start.x + 60, start.y + 20);
  await page.mouse.down();
  await page.mouse.move(start.x + 90, start.y + 40, { steps: 5 });
  await page.mouse.move(target.x + 80, target.y + 120, { steps: 10 });
  await page.mouse.up();
  await expect(page.getByRole("status").filter({ hasText: "Tim moved to" })).toBeVisible();
  await expect(lane(page, "In progress").getByRole("article")).toHaveCount(1);

  await card(page, "Tim Berners-Lee")
    .getByRole("button", { name: /^Open / })
    .click();
  await expect(page.getByRole("heading", { level: 1, name: "Tim Berners-Lee" })).toBeVisible();
  const editor = page.getByRole("textbox", { name: "Message" });
  await expect(editor).toContainText("Hi Tim,");

  await editor.click();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/callout");
  await page.keyboard.press("Enter");
  await page.keyboard.type("It leaves tomorrow.");
  await expect(page.getByText(/^Draft saved/)).toBeVisible();
  await page.getByRole("tab", { name: "Preview" }).last().click();
  await expect(page.frameLocator("iframe").getByText("It leaves tomorrow.")).toBeVisible();

  await page.getByRole("button", { name: "Send email" }).click();
  await expect(page.getByText("Sent to Tim")).toBeVisible(leaves);

  // The next email goes under the one that left, which can be read whole.
  await page.getByRole("button", { name: "Write another" }).click();
  await expect(page.getByRole("button", { name: "Send email" })).toBeInViewport();
  const history = page.getByRole("region", { name: "History", exact: true });
  await history.getByRole("button", { name: /leaves soon/ }).click();
  const sent = history.getByText("It leaves tomorrow.");
  await expect(sent).toBeInViewport({ ratio: 1 });
  const [above, below] = await Promise.all([sent.boundingBox(), editor.boundingBox()]);
  if (!above || !below) throw new Error("The email that left or the next one is not visible");
  expect(below.y).toBeGreaterThan(above.y + above.height);

  // A new event does not move the page of who is reading.
  const first = history.getByRole("listitem").first();
  await first.scrollIntoViewIfNeeded();
  await page.getByRole("button", { name: /^Person of support: / }).click();
  await page.getByRole("menuitemradio", { name: "Nobody" }).click();
  await expect(page.getByRole("button", { name: "Person of support: Nobody" })).toBeVisible();
  await expect(first).toBeInViewport({ ratio: 1 });
  await page.getByRole("link", { name: "Back to Support" }).click();
  await expect(lane(page, "Waiting for an answer").getByRole("article")).toHaveCount(1);
});

test("one answer goes to everyone with the same cause", async ({ page }) => {
  await page.goto("/admin/support");
  await page.getByRole("button", { name: /^Open The bank rejected the payment, 5 people/ }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("5 people with the same cause");
  await page.getByRole("checkbox", { name: /^Ada Lovelace/ }).uncheck();
  await page.getByRole("button", { name: "Send to 4 people" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Send 4 emails?" });
  await expect(dialog).not.toContainText("Ada Lovelace");
  await dialog.getByRole("button", { name: "Send 4 emails" }).click();
  await expect(page.getByText("4 emails sent")).toBeVisible(leaves);
});

test("the catalog says what stops people", async ({ page }) => {
  await page.goto("/admin/support/causes");
  await page.getByRole("link", { name: "The carrier did not pick up the order" }).click();
  await expect(page.getByText("Suggested replies")).toBeVisible();
  await page.getByRole("button", { name: "Edit" }).click();
  await page.getByLabel("When it happens").fill("The order waits for the carrier.");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByText("The order waits for the carrier.")).toBeVisible();
});
