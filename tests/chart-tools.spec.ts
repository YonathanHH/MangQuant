import { test, expect } from "@playwright/test";
test.use({ channel: "msedge" });

test("applies a Pine overlay and keeps drawings with their instrument", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 850 });
  await page.goto("http://localhost:1420");
  await expect(page.locator(".chart canvas").first()).toBeVisible();
  await page.getByRole("button", { name: "Pine editor", exact: true }).click();
  const editor = page.getByLabel("Pine script", { exact: true });
  await editor.fill('indicator("Test", overlay=true)\nplot(ta.sma(close, 0))');
  await page.getByRole("button", { name: "Apply to chart" }).click();
  await expect(page.getByRole("alert")).toContainText("Line 2");
  await page.getByRole("button", { name: "Load example" }).click();
  await page.getByRole("button", { name: "Apply to chart" }).click();
  await expect(page.locator(".pine-legend")).toContainText("EMA 20");
  await page.getByRole("button", { name: "Hide plots" }).click();
  await expect(page.locator(".pine-legend")).toHaveCount(0);
  await page.getByRole("button", { name: "Show plots" }).click();
  await page.getByRole("button", { name: "Trendline", exact: true }).click();
  const chart = page.locator(".chart");
  await chart.click({ position: { x: 160, y: 110 } });
  await expect(page.getByRole("status")).toContainText("different candle");
  await chart.click({ position: { x: 330, y: 165 } });
  await expect(
    page.getByRole("button", { name: "Undo last drawing" }),
  ).toBeEnabled();
  await page.getByRole("button", { name: "Horizontal level" }).click();
  await chart.click({ position: { x: 230, y: 130 } });
  const saved = () =>
    page.evaluate(() =>
      JSON.parse(localStorage.getItem("mangquant.chart.drawings:BBCA") ?? "[]"),
    );
  await expect
    .poll(async () => (await saved()).map((d: { kind: string }) => d.kind))
    .toEqual(["trend", "level"]);
  await page.reload();
  await expect(
    page.getByRole("button", { name: "Undo last drawing" }),
  ).toBeEnabled();
  await expect(page.locator(".pine-legend")).toContainText("SMA 50");
  await page.locator(".stock").filter({ hasText: "BBRI" }).click();
  await expect(
    page.getByRole("button", { name: "Undo last drawing" }),
  ).toBeDisabled();
  await page.locator(".stock").filter({ hasText: "BBCA" }).click();
  await page.getByRole("button", { name: "Undo last drawing" }).click();
  expect(await saved()).toHaveLength(1);
});
