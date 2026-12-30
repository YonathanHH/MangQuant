import { test, expect } from "@playwright/test";
test.use({ channel: "msedge" });
test("add a symbol and edit saved chart annotations", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("http://localhost:1420");
  await page.getByRole("button", { name: "Add instrument" }).click();
  await expect(
    page.getByRole("heading", { name: "Data sources" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByTitle("Collapse drawing tools").click();
  await expect(page.getByText("Trendline", { exact: true })).toHaveCount(0);
  await page.getByTitle("Show drawing tools").click();
  const chart = page.locator(".chart");
  const stored = () =>
    page.evaluate(() =>
      JSON.parse(localStorage.getItem("mangquant.chart.drawings:BBCA") ?? "[]"),
    );
  const drag = async (
    x: number,
    y: number,
    dx: number,
    dy: number,
    cancel = false,
  ) => {
    const box = (await chart.boundingBox())!;
    await page.mouse.move(box.x + x, box.y + y);
    await page.mouse.down();
    await page.mouse.move(box.x + x + dx, box.y + y + dy, { steps: 5 });
    if (cancel) await page.keyboard.press("Escape");
    await page.mouse.up();
  };
  await page.getByText("Trendline", { exact: true }).click();
  await chart.click({ position: { x: 152, y: 90 } });
  await chart.hover({ position: { x: 350, y: 140 } });
  await expect(chart.locator("circle")).toHaveCount(2);
  await chart.click({ position: { x: 350, y: 140 } });
  const original = (await stored())[0];
  await drag(350, 140, -80, 20);
  const shortened = (await stored())[0];
  expect(shortened.from).toEqual(original.from);
  expect(shortened.to.time).not.toEqual(original.to.time);
  await drag(211, 125, 30, 20);
  expect((await stored())[0].from.time).not.toEqual(original.from.time);
  await page.getByTitle("Undo last drawing").click();
  expect((await stored())[0]).toEqual(shortened);
  await page.getByText("Horizontal level", { exact: true }).click();
  await chart.click({ position: { x: 225, y: 190 } });
  const before = await stored();
  await drag(310, 190, 0, -40, true);
  expect(await stored()).toEqual(before);
  await drag(310, 190, 0, -40);
  const after = await stored();
  expect(after[1].price).toBeGreaterThan(before[1].price);
  await page.reload();
  await expect(page.getByTitle("Undo last drawing")).toBeEnabled();
  expect(await stored()).toEqual(after);
  await chart.click({ position: { x: 360, y: 150 } });
  await page.keyboard.press("Delete");
  expect(await stored()).toEqual([shortened]);
  expect(errors).toEqual([]);
});
