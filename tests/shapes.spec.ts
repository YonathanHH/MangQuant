import { test, expect } from "@playwright/test";
test.use({ channel: "msedge", viewport: { width: 1440, height: 900 } });
test("directional Fibonacci, resizable zone and editable chart note", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("http://localhost:1420");
  const chart = page.locator(".chart"),
    button = (name: string) => page.getByRole("button", { name, exact: true });
  const point = (x: number, y: number) => chart.click({ position: { x, y } });
  const drag = async (x: number, y: number, dx: number, dy: number) => {
    const box = (await chart.boundingBox())!;
    await page.mouse.move(box.x + x, box.y + y);
    await page.mouse.down();
    await page.mouse.move(box.x + x + dx, box.y + y + dy, { steps: 5 });
    await page.mouse.up();
  };
  const saved = () =>
    page.evaluate(() =>
      JSON.parse(localStorage.getItem("mangquant.chart.drawings:BBCA") ?? "[]"),
    );
  await button("Fibonacci retracement").click();
  await point(400, 60);
  await chart.hover({ position: { x: 100, y: 260 } });
  const fib = chart.locator('[data-kind="fib"]');
  await expect(fib.locator("text")).toHaveCount(7);
  await point(100, 260);
  const original = (await saved())[0];
  expect(original.from.time > original.to.time).toBeTruthy();
  await expect(fib.locator("text").first()).toContainText(
    "0%  " + Math.round(original.to.price).toLocaleString("en-US"),
  );
  await expect(fib).toContainText("61.8%");
  await drag(100, 260, 50, -25);
  expect((await saved())[0].to.time).not.toEqual(original.to.time);
  await button("Rectangle").click();
  await point(530, 85);
  await point(750, 170);
  const rect = chart.locator('[data-kind="rectangle"] rect');
  await expect(rect).toBeVisible();
  const before = (await saved())[1];
  await drag(530, 170, 45, 30);
  expect((await saved())[1].from.time).not.toEqual(before.from.time);
  expect((await saved())[1].to.price).not.toEqual(before.to.price);
  await button("Text").click();
  await point(525, 250);
  await page.getByLabel("Annotation text").fill("Watch <support>");
  await button("Save text").click();
  await expect(chart.locator(".note")).toHaveText("Watch <support>");
  await drag(560, 250, 35, 25);
  await button("Edit text").click();
  await page.getByLabel("Annotation text").fill("Support zone");
  await page.keyboard.press("Enter");
  await expect(chart.locator(".note")).toHaveText("Support zone");
  await page.reload();
  await expect(chart.locator(".note")).toHaveText("Support zone");
  await expect(rect).toBeVisible();
  await expect(fib).toBeVisible();
  await page.screenshot({ path: ".local/chart-r3.png" });
  const relativeWidth = () =>
    rect.evaluate(
      (el) =>
        el.getBoundingClientRect().width /
        el.closest("svg")!.getBoundingClientRect().width,
    );
  const originalWidth = await relativeWidth();
  const snapshot = await saved();
  await button("6M").click();
  await expect.poll(relativeWidth).toBeLessThan(originalWidth * 0.6);
  await button("3M").click();
  await expect.poll(relativeWidth).toBeCloseTo(originalWidth, 4);
  await chart.locator(".note").click({ force: true });
  await page.keyboard.press("Delete");
  await expect(chart.locator(".note")).toHaveCount(0);
  await page.getByTitle("Undo last drawing").click();
  expect(await saved()).toEqual(snapshot);
  await page.locator(".stock").filter({ hasText: "BBRI" }).click();
  await expect(chart.locator("[data-kind]")).toHaveCount(0);
  expect(errors).toEqual([]);
});
