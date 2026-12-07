import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.goto("/ui/viewer");
});

test("a PDF is drawn with selectable text, zoom, pages and marks", async ({ page }) => {
  const viewer = page.getByRole("region", { name: "File viewer" });
  const first = viewer.locator('[data-page="1"]');
  const controls = viewer.getByRole("toolbar", { name: "Document controls" });
  await expect(viewer.getByRole("img", { name: "Page 1" })).toBeVisible();
  await expect(controls.getByText("Page 1 of 3")).toBeVisible();
  await expect(first.locator(".qb-viewer-text-layer")).toContainText("Registration certificate");
  await expect
    .poll(() => first.locator("canvas").evaluate((canvas: HTMLCanvasElement) => canvas.width))
    .toBeGreaterThan(300);

  const width = async () => (await first.boundingBox())?.width ?? 0;
  const fitted = await width();
  await viewer.getByRole("button", { name: "Zoom in" }).click();
  await expect(viewer.getByRole("button", { name: "110%" })).toBeVisible();
  // Page widths are whole pixels.
  expect(Math.abs((await width()) - fitted * 1.1)).toBeLessThan(2);
  await viewer.getByRole("button", { name: "110%" }).click();
  await expect(viewer.getByRole("button", { name: "Fit" })).toBeVisible();

  await viewer.getByRole("button", { name: "Next page" }).click();
  await expect(controls.getByText("Page 2 of 3")).toBeVisible();
  await expect(viewer.locator('[data-page="2"] .qb-viewer-text-layer')).toContainText(
    "History of holders",
  );

  await viewer.getByRole("button", { name: "Year 2026" }).click();
  const mark = viewer.locator('[data-mark="year"]');
  await expect(mark).toHaveAttribute("aria-pressed", "true");
  await expect(mark).toBeInViewport();
});

test("each kind of file has its view", async ({ page }) => {
  const viewer = page.getByRole("region", { name: "File viewer" });
  const next = viewer.getByRole("button", { name: "Next file" });
  await next.click();
  await expect(viewer.getByRole("heading", { name: "Odometer photo" })).toBeVisible();
  await expect(viewer.getByRole("img", { name: "odometer.svg" })).toBeVisible();
  await next.click();
  await expect(viewer.locator("pre")).toContainText('<inspection plate="QB-2048"');
  await next.click();
  await expect(viewer.getByText("This format has no preview.")).toBeVisible();
  await expect(viewer.getByRole("link", { name: "Download" })).toHaveAttribute(
    "download",
    "photos.zip",
  );
  await next.click();
  await expect(viewer.getByRole("alert")).toContainText("The file could not be loaded.");
  await expect(viewer.getByRole("button", { name: "Retry" })).toBeVisible();
  await next.click();
  await expect(viewer.getByText("This item has no file.")).toBeVisible();
  await expect(next).toBeDisabled();
  await expect(viewer.getByRole("group", { name: "File 6 of 6" })).toBeVisible();
});

test("the side panel is next to the document, under it in a narrow space, and hides", async ({
  page,
}) => {
  const viewer = page.getByRole("region", { name: "File viewer" });
  const area = viewer.getByRole("group", { name: "certificate.pdf" });
  const panel = viewer.locator("aside");
  const box = async (locator: typeof area) => (await locator.boundingBox()) ?? { x: 0, y: 0 };
  expect((await box(panel)).x).toBeGreaterThan((await box(area)).x);
  expect((await box(panel)).y).toBeLessThan((await box(area)).y);

  await page.setViewportSize({ width: 640, height: 900 });
  await expect.poll(async () => (await box(panel)).y).toBeGreaterThan((await box(area)).y);

  await viewer.getByRole("button", { name: "Hide details" }).click();
  await expect(panel).toBeHidden();
  await expect(viewer.getByRole("button", { name: "Show details" })).toBeVisible();
});
