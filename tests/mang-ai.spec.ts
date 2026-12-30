import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
test.use({ channel: "msedge", viewport: { width: 1440, height: 930 } });
test("formats model output and previews validated strategy and Pine drafts", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const calls: { cmd: string; args: Record<string, string> }[] = [];
  const answer =
    "**Visible Price Range Overview**\n\n| Metric | Value |\n|-------|-------:|\n| Sessions | 65 |\n| Close | 9,250 |\n\n### Recommendation\n- Enter above the prior 20-day high.\n- Exit below the prior 10-day low.\n\nUse `ta.highest` for the upper band.\n\n<img src=x onerror=alert(1)> ![image](https://invalid.example/chart)";
  const script =
    'indicator("Range", overlay=true)\nplot(ta.highest(high,20), title="Upper band")';
  const strategy = JSON.parse(
    readFileSync("examples/strategies/daily-breakout.strategy.json", "utf8"),
  ).strategy;
  await page.exposeFunction(
    "fixture",
    (cmd: string, args: Record<string, string>) => {
      calls.push({ cmd, args });
      if (cmd === "demo") return readFileSync("public/demo.csv", "utf8");
      if (cmd === "ai_profiles")
        return [
          {
            id: 1,
            name: "Test model",
            model: "fixture",
            endpoint: "http://localhost:11434/v1",
          },
        ];
      if (cmd === "ai_ask")
        return { text: answer, total_tokens: 105, truncated: false };
      if (cmd === "ai_draft") return strategy;
      if (cmd === "ai_pine")
        return args.instruction === "invalid"
          ? "alert(1)"
          : "```pine\n" + script + "\n```";
      return [];
    },
  );
  await page.addInitScript(() =>
    Object.assign(window, {
      isTauri: true,
      __TAURI_INTERNALS__: { invoke: (window as any).fixture },
    }),
  );
  await page.goto("http://localhost:1420");
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await click("Mang AI");
  await page.getByLabel("Ask Mang AI").fill("Suggest a breakout strategy");
  await page.getByLabel(/Auto-draft strategy/).check();
  await click("Send");
  await expect(page.getByLabel("Strategy name")).toHaveValue(strategy.name);
  expect(calls.find((c) => c.cmd === "ai_draft")?.args.recommendation).toEqual(
    answer,
  );
  await page.getByTitle("Close strategy builder").click();
  const reply = page.locator(".ai-reply");
  await expect(reply.locator("strong")).toHaveText(
    "Visible Price Range Overview",
  );
  await expect(reply.locator("td")).toHaveCount(4);
  await expect(reply.locator("li")).toHaveCount(2);
  await expect(reply.locator("img")).toHaveCount(0);
  await expect(reply.locator("code")).toHaveText("ta.highest");
  await page.screenshot({ path: ".local/ai4.png" });
  await click("Draft from reply");
  await expect(page.getByLabel("Strategy name")).toHaveValue(strategy.name);
  await page.getByTitle("Close strategy builder").click();
  await click("Write Pine");
  const editor = page.getByLabel("Pine script", { exact: true });
  await expect(editor).toHaveValue(script);
  await page.getByText("Write with Mang AI").click();
  await page.getByLabel("Pine request").fill("invalid");
  await click("Generate Pine");
  await expect(page.locator(".pine-assist [role=alert]")).toContainText(
    "Line 1",
  );
  await expect(editor).toHaveValue(script);
  await page.getByLabel("Include current script").uncheck();
  await page.getByLabel("Pine request").fill("Show highs");
  await click("Generate Pine");
  await click("Use in editor");
  expect(calls.filter((c) => c.cmd === "ai_pine").at(-1)?.args.source).toBe("");
  await click("Apply to chart");
  await expect(page.locator(".pine-legend")).toContainText("Upper band");
  expect(errors).toEqual([]);
});
