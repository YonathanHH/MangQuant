import { createServer } from "node:http";
import { expect } from "@playwright/test";
import { readFileSync } from "node:fs";

// Only use this loopback fixture with the isolated smoke-test WebView.
export async function smokeAI(page, rpc, click) {
  const calls = [];
  const answer =
    "**Range breakout**\n\n| Signal | Days |\n|---|---:|\n| Entry | 20 |\n| Exit | 10 |\n\nEnter above the prior 20-day high and exit below the prior 10-day low.";
  const strategy = JSON.parse(
    readFileSync("examples/strategies/daily-breakout.strategy.json", "utf8"),
  ).strategy;
  const overlay =
    'indicator("Breakout", overlay=true)\nplot(ta.highest(high, 20), title="Upper")';
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const { messages } = JSON.parse(body);
    calls.push(messages[1].content);
    const system = messages[0].content;
    const content = system.includes("JSON strategy")
      ? JSON.stringify(strategy)
      : system.includes("complete price overlay")
        ? overlay
        : answer;
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        choices: [{ message: { content }, finish_reason: "stop" }],
      }),
    );
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const endpoint = "http://127.0.0.1:" + server.address().port + "/v1";
  let id;
  try {
    const saved = await rpc("ai_save", {
      id: null,
      profile: { name: "Local QA", model: "qa-fixture", endpoint },
      key: null,
      clearKey: false,
    });
    id = saved.id;
    await page.evaluate(
      (value) => localStorage.setItem("mang-ai-profile", String(value)),
      id,
    );
    await click("Mang AI");
    await expect(page.locator(".ai-profile select")).toHaveValue(String(id));
    await page.getByLabel("Ask Mang AI").fill("Suggest daily breakout rules");
    await page.getByLabel(/Auto-draft strategy/).check();
    await click("Send");
    await expect(page.locator(".ai-reply strong")).toHaveText("Range breakout");
    await expect(page.locator(".ai-reply tbody tr")).toHaveCount(2);
    await expect(page.getByLabel("Strategy name")).toHaveValue(strategy.name);
    expect(calls[1]).toContain(answer);
    await page.getByTitle("Close strategy builder").click();
    await click("Write Pine");
    await expect(page.getByLabel("Pine script", { exact: true })).toHaveValue(
      overlay,
    );
    expect(calls[2]).toContain(answer);
    await page.getByText("Write with Mang AI").click();
    await expect(page.getByLabel("Pine inference profile")).toHaveValue(
      String(id),
    );
    await page.getByLabel("Pine request").fill("Keep the upper band");
    await click("Generate Pine");
    await click("Use in editor");
    expect(calls[3]).toContain(overlay);
    await click("Apply to chart");
    await expect(page.locator(".pine-legend")).toContainText("Upper");
    console.log(
      "Passed local inference, Markdown, automatic strategy draft and Pine assistance",
    );
  } finally {
    server.close();
    if (id) await rpc("ai_delete", { id });
  }
}
