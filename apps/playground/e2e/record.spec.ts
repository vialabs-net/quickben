import { expect, test } from "@playwright/test";

test("the board shows who has a role on the chosen day", async ({ page }) => {
  await page.goto("/ui/record");
  const board = page.getByRole("region", { name: "Roles" });
  const detail = board.getByRole("complementary", { name: "Selected role" });
  await expect(detail).toContainText("Ada Lovelace");
  // One line from the vehicle to each role. They are drawn in the browser.
  await expect(board.locator('.qb-record-gutter path[d^="M0"]')).toHaveCount(3);

  await board.locator('input[type="date"]').fill("2024-01-10");
  await expect(detail).toContainText("Harbor Motors");
  await expect(board.locator('.qb-record-gutter path[d^="M0"]')).toHaveCount(1);
  await expect(page).toHaveURL(/at=2024-01-10/);

  await board.getByRole("button", { name: "Today" }).click();
  await expect(page).not.toHaveURL(/at=/);
  await board.locator('[data-wire="i2"]').click();
  await expect(detail).toContainText("Fjord Insurance");
  await expect(page).toHaveURL(/role=i2/);
});

test("a file opens from the menu next to the viewer", async ({ page }) => {
  await page.goto("/ui/record");
  const menu = page.getByRole("navigation", { name: "Files of the vehicle" });
  await expect(menu.getByText("Missing: insurance policy.")).toBeVisible();
  await menu.getByRole("button", { name: "Odometer photo" }).click();
  await expect(page.getByRole("img", { name: "odometer.svg" })).toBeVisible();
  await page.getByRole("tab", { name: "Activity" }).click();
  await expect(page.getByRole("tabpanel")).toContainText("Service at 40,000 km");
});

test("the timeline stays under the pointer while the date is dragged", async ({ page }) => {
  // So narrow that a date in the header takes a second line.
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto("/ui/record");
  const board = page.getByRole("region", { name: "Roles" });
  const header = async () => (await board.getByText("Who has a role on").boundingBox())?.height;
  const short = await header();
  const date = board.getByRole("slider");
  await date.scrollIntoViewIfNeeded();
  const top = async () => (await date.boundingBox())?.y ?? 0;
  const { x, y, width, height } = (await date.boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };
  await page.mouse.move(x + width - 1, y + height / 2);
  await page.mouse.down();
  const start = await top();
  for (const [share, roles] of [
    [0.6, 3],
    [0.08, 1],
    [0.9, 3],
  ] as const) {
    await page.mouse.move(x + width * share, y + height / 2, { steps: 4 });
    await expect(board.locator(".qb-record-relations [data-wire]")).toHaveCount(roles);
    expect(await top()).toBeCloseTo(start, 1);
    expect(await header()).toBeGreaterThan(short ?? 0);
  }
  await page.mouse.up();
});

test("the page opens at the tab that the address names", async ({ page }) => {
  await page.goto("/ui/record?tab=activity");
  await expect(page.getByRole("tab", { name: "Activity" })).toBeInViewport();
  await page.getByRole("tab", { name: "Files" }).click();
  await expect(page.getByRole("navigation", { name: "Files of the vehicle" })).toBeInViewport();
});

test("nothing is wider than a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto("/ui/record");
  await expect(page.getByRole("heading", { name: "Northwind Courier 2.0" })).toBeVisible();
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
