import { test, expect } from "@playwright/test";
test.use({ channel: "msedge" });
test("workspace controls fit across desktop widths", async ({ page }) => {
  await page.goto("http://localhost:1420");
  await expect(page.getByTitle("Preferences")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  for (const width of [940, 1024, 1131, 1280, 1311, 1366, 1440, 1491, 1920]) {
    await page.setViewportSize({ width, height: 660 });
    const right = await page
      .getByTitle("Preferences")
      .evaluate((el) => el.getBoundingClientRect().right);
    expect(right, "Preferences at " + width).toBeLessThanOrEqual(width);
  }
});
test("recover favorites and protect reset", async ({ page }) => {
  await page.goto("http://localhost:1420");
  await page.evaluate(() => localStorage.setItem("stars", "{bad"));
  await page.reload();
  await page.getByTitle("Add favorite").click();
  await page.getByTitle("Preferences").click();
  await page.getByText("Reset layout and favorites").click();
  await page.getByText("Cancel", { exact: true }).click();
  await page.keyboard.press("Escape");
  await page.getByTitle("Favorites").click();
  await expect(page.locator(".stock")).toHaveCount(1);
  await page.getByTitle("Preferences").click();
  await page.getByText("Reset layout and favorites").click();
  await page.getByText("Confirm reset").click();
  await page.getByTitle("Favorites").click();
  await expect(page.getByText("Star a symbol to add it here.")).toBeVisible();
});
