import { expect, test } from "@playwright/test";

const rows = "tbody tr";

test("the header filters the list and orders it", async ({ page }) => {
  await page.goto("/ui/directory");
  const filters = page.getByRole("search", { name: "Filter customers" }).last();
  await expect(page.locator(rows)).toHaveCount(20);

  await filters.getByRole("combobox", { name: "Plan" }).selectOption("Team");
  await expect(page).toHaveURL(/plan=Team/);
  await expect(page.locator(rows).first()).toContainText("Team");
  await expect(page.locator(rows).filter({ hasText: "Business" })).toHaveCount(0);

  await filters.getByTitle("Seats").click();
  await filters.getByLabel("At least").fill("100");
  await filters.getByRole("button", { name: "Apply filters" }).click();
  await expect(page).toHaveURL(/seats=100/);
  await expect(filters.getByText("100 or more")).toBeVisible();

  await filters.getByRole("combobox", { name: "Order by" }).selectOption("name");
  await expect(page).toHaveURL(/sort=name/);
  await expect(page.locator(rows).first()).toContainText(/^(Amber|Birch)/);

  await page.getByRole("link", { name: "Clear filters and order" }).click();
  await expect(page).toHaveURL(/\/ui\/directory$/);
});

test("the next rows load when the end is near", async ({ page }) => {
  await page.goto("/ui/directory");
  await expect(page.locator(rows)).toHaveCount(20);
  await page.locator(rows).last().scrollIntoViewIfNeeded();
  await expect(page.locator(rows)).toHaveCount(40);
  await page.locator(rows).last().scrollIntoViewIfNeeded();
  await expect(page.getByText("56 customers")).toBeVisible();
});

test("going back finds the list as it was left", async ({ page }) => {
  await page.goto("/ui/directory");
  for (const count of [20, 40, 56]) {
    await expect(page.locator(rows)).toHaveCount(count);
    await page.locator(rows).last().scrollIntoViewIfNeeded();
  }
  const row = page.locator(rows).nth(45);
  await row.getByRole("link").first().click();
  await expect(page).toHaveURL(/\/ui\/record/);
  await page.goBack();
  await expect(page.locator(rows)).toHaveCount(56);
  await expect(row).toBeInViewport();
});

test("on a phone each row is a card and the filters are in one menu", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto("/ui/directory?plan=Free");
  const filters = page.getByRole("search", { name: "Filter customers" }).first();
  await filters.getByText("Filters (1)").click();
  await filters.getByRole("combobox", { name: "Plan" }).selectOption("Business");
  await filters.getByRole("button", { name: "Apply filters" }).click();
  await expect(page).toHaveURL(/plan=Business/);
  await expect(page.locator(rows).first()).toContainText("Business");
  const width = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(width).toBeLessThanOrEqual(390);
});
