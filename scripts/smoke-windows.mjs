import { spawn } from "node:child_process";
import { readFileSync, mkdirSync, mkdtempSync } from "node:fs";
import { resolve } from "node:path";
import { chromium, expect } from "@playwright/test";
import { setTimeout as wait } from "node:timers/promises";

const read = (path) => readFileSync(path, "utf8");
const version = JSON.parse(read("package.json")).version;
const exe = resolve(
  process.argv[2] || "src-tauri/target/release/mangquant.exe",
);
mkdirSync(".local", { recursive: true });
const profile = mkdtempSync(resolve(".local/smoke-"));
const app = spawn(exe, [], {
  env: {
    ...process.env,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=0",
    WEBVIEW2_USER_DATA_FOLDER: profile,
  },
});
let browser;
try {
  for (let attempt = 0; attempt < 60 && !browser; attempt++) {
    await wait(500);
    if (app.exitCode !== null) throw Error("Desktop app exited during launch");
    let port;
    try {
      port = Number(
        read(profile + "/EBWebView/DevToolsActivePort").split("\n")[0],
      );
    } catch {
      continue;
    }
    if (port)
      browser = await chromium
        .connectOverCDP("http://127.0.0.1:" + port)
        .catch(() => null);
  }
  if (!browser) throw Error("WebView2 did not start a debugging session.");
  const ctx = browser.contexts()[0],
    page = ctx.pages()[0] ?? (await ctx.waitForEvent("page"));
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click({ timeout: 10000 });
  const rpc = (cmd, args = {}) =>
    page.evaluate(
      ({ cmd, args }) => window.__TAURI_INTERNALS__.invoke(cmd, args),
      { cmd, args },
    );
  await expect(page.locator("footer")).toContainText("v" + version, {
    timeout: 15000,
  });
  await expect(page.locator("h1")).toHaveText("BBCA");
  await click("Add instrument");
  await expect(page.locator(".connections")).toBeVisible();
  await page.keyboard.press("Escape");
  await click("Pine editor");
  await click("Apply to chart");
  await expect(page.locator(".pine-legend")).toContainText("EMA 20");
  await click("Trendline");
  for (const x of [150, 310])
    await page.locator(".chart").click({ position: { x, y: 100 + x / 10 } });
  await expect(page.getByTitle("Undo last drawing")).toBeEnabled();
  const chart = page.locator(".chart");
  const box = await chart.boundingBox();
  const endpoint = () =>
    page.evaluate(
      () =>
        JSON.parse(localStorage.getItem("mangquant.chart.drawings:BBCA"))[0].to
          .time,
    );
  const oldEnd = await endpoint();
  await page.mouse.move(box.x + 310, box.y + 131);
  await page.mouse.down();
  await page.mouse.move(box.x + 225, box.y + 115, { steps: 5 });
  await page.mouse.up();
  await expect.poll(endpoint).not.toBe(oldEnd);
  for (const [tool, kind] of [
    ["Fibonacci retracement", "fib"],
    ["Rectangle", "rectangle"],
  ]) {
    await click(tool);
    await chart.click({ position: { x: 100, y: 45 } });
    await chart.click({ position: { x: 320, y: 155 } });
    await expect(chart.locator('[data-kind="' + kind + '"]')).toBeVisible();
  }
  await click("Text");
  await chart.click({ position: { x: 270, y: 120 } });
  await page.getByLabel("Annotation text").fill("Desktop note");
  await click("Save text");
  await expect(chart.locator(".note")).toHaveText("Desktop note");
  console.log("Passed Fibonacci, rectangle and chart text");
  await click("Research");
  await click("Demo");
  await expect(page.locator("tbody tr")).toHaveCount(10);
  await click("Strategy Lab");
  await click("Build strategy");
  await click("Run backtest");
  await expect(
    page.getByRole("heading", { name: "Daily breakout", exact: true }),
  ).toBeVisible();
  console.log("Passed chart tools, research screen and demo backtest");
  const asset = await rpc("import_csv", {
    spec: { source: "CSV", symbol: "QA", venue: "US", currency: "USD" },
    save: false,
    data: "date,open,high,low,close,volume\n2025-01-02,10,12,9,11,30\n2025-01-03,11,13,10,12,40",
  });
  expect(asset.bars).toHaveLength(2);
  await rpc("extension_preview", {
    data: read("examples/providers/bitstamp-daily.provider.json"),
  });
  const strategy = await rpc("strategy_import", {
    data: read("examples/strategies/daily-breakout.strategy.json"),
  });
  expect(strategy.name).toBe("Daily breakout");
  for (const cmd of [
    "cached",
    "portfolio_load",
    "ai_profiles",
    "extension_list",
  ])
    await rpc(cmd);
  await rpc("macro_snapshot", { country: "ID", refresh: false });
  await rpc("decision_board", {
    limits: { minClosedTrades: 10, minReturnPct: 0, maxDrawdownPct: 25 },
  });
  if (process.argv.includes("--ai")) {
    const { smokeAI } = await import("./smoke-ai.mjs");
    await click("Markets");
    await smokeAI(page, rpc, click);
  }
  expect(errors).toEqual([]);
  console.log(
    "Passed CSV preview, community examples and local workspace reads",
  );
} finally {
  await browser?.close();
  app.kill();
}
