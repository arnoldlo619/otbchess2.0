import { mkdirSync, writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

const artifacts = "/home/ubuntu/scout-qa";
mkdirSync(artifacts, { recursive: true });

test("live providers resolve the actual scout UI and requested formats", async ({ page }, testInfo) => {
  test.skip(process.env.SCOUT_LIVE_QA !== "1", "Opt-in live provider integration; controlled regressions run without network dependencies.");
  test.setTimeout(150_000);
  const outcomes: unknown[] = [];
  await page.goto("/prep/humblelowkey?provider=chesscom&tc=all");
  await expect(page.getByTestId("scout-active-scope")).toHaveText("Chess.com · All formats", { timeout: 40_000 });
  await expect(page.getByRole("heading", { name: "humblelowkey", exact: true })).toBeVisible();
  outcomes.push({ provider: "chesscom", format: "all", status: "rendered" });
  for (const format of ["rapid", "blitz", "all"] as const) {
    await page.getByRole("button", { name: "Scout opponent filters" }).click();
    await page.getByTestId(`tc-filter-${format}`).click();
    const responsePromise = page.waitForResponse(response => {
      const url = new URL(response.url());
      return url.pathname === "/api/prep/humblelowkey" && url.searchParams.get("tc") === format;
    }, { timeout: 40_000 });
    await page.getByRole("button", { name: "Run scout", exact: true }).click();
    await page.keyboard.press("Escape");
    const response = await responsePromise;
    const report = await response.json();
    outcomes.push({ provider: "chesscom", format, status: response.status(), breakdown: report.opponent?.timeControlSplit, avgRating: report.opponent?.avgRating, error: report.error });
    expect(response.ok(), JSON.stringify(report)).toBe(true);
    if (format !== "all") expect(Object.entries(report.opponent.timeControlSplit).filter(([, value]) => (value as { games: number }).games > 0).map(([key]) => key)).toEqual([format]);
    await expect(page.getByTestId("scout-active-scope")).toHaveText(`Chess.com · ${format === "all" ? "All formats" : format[0].toUpperCase() + format.slice(1)}`);
  }
  await page.screenshot({ path: `${artifacts}/${testInfo.project.name}-live-chesscom.png` });
  await page.goto("/prep/DrNykterstein?provider=lichess&tc=blitz");
  await expect(page.getByTestId("scout-active-scope")).toHaveText("Lichess · Blitz", { timeout: 40_000 });
  await expect(page.getByRole("heading", { name: /^drnykterstein$/i })).toBeVisible();
  await expect(page.getByText("30 blitz", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  outcomes.push({ provider: "lichess", username: "DrNykterstein", format: "blitz", status: "rendered", games: 30 });
  await page.screenshot({ path: `${artifacts}/${testInfo.project.name}-live-lichess.png` });
  writeFileSync(`${artifacts}/${testInfo.project.name}-live-results.json`, JSON.stringify(outcomes, null, 2));
});
