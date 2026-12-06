import { mkdirSync, writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { scoutFixFixture } from "../tests/fixtures/scout-four-fixes";

const artifacts = "/home/ubuntu/scout-audit-qa";
mkdirSync(artifacts, { recursive: true });

test("normal Scout print view matches the opponent's deterministic score and W–D–L record", async ({ page }) => {
  await page.route("**/api/prep/humblelowkey?**", route => {
    const report = scoutFixFixture("chesscom", "rapid").report;
    report.opponent.record = { white: { w: 12, d: 1, l: 2 }, black: { w: 12, d: 1, l: 2 } };
    return route.fulfill({ json: report });
  });
  await page.goto("/prep");
  await page.getByRole("textbox", { name: "Chess.com opponent username" }).fill("humblelowkey");
  await page.getByRole("button", { name: "Scout opponent filters" }).click();
  await page.getByTestId("tc-filter-rapid").click();
  await page.getByRole("button", { name: "Run scout", exact: true }).click();
  await expect(page.getByTestId("scout-score-metric")).toContainText("83% · 24–2–4 (W–D–L)");
  await expect(page.getByTestId("scout-export-score-metric")).toContainText("83% · 24–2–4 (W–D–L)");
  // Retain the real popup and generated HTML; suppress only the OS print dialog and timed close.
  await page.evaluate(() => {
    const originalOpen = window.open.bind(window);
    window.open = (...args) => {
      const popup = originalOpen(...args);
      if (popup) { popup.print = () => {}; popup.close = () => {}; }
      return popup;
    };
  });
  await page.getByRole("button", { name: "Export report" }).click();
  const opened = page.waitForEvent("popup");
  await page.getByRole("menuitem", { name: "Print / Save PDF", exact: true }).click();
  const popup = await opened;
  await expect(popup.getByTestId("scout-export-score-metric")).toContainText("83% · 24–2–4 (W–D–L)");
  await expect(popup.getByText("Score %", { exact: true })).toHaveCount(1);
  await expect(popup.getByText("80% as White · 80% as Black", { exact: true })).toBeVisible();
  await expect(popup.getByText("Opponent win rate", { exact: true })).toHaveCount(0);
  await popup.close();
});

test("live audit Scout Rapid → Blitz → cached Rapid closes filters without Escape", async ({ page }, testInfo) => {
  test.skip(process.env.SCOUT_LIVE_QA !== "1", "Opt-in public provider verification.");
  test.setTimeout(120_000);
  const requests: string[] = [];
  const outcomes: unknown[] = [];
  page.on("request", request => {
    const url = new URL(request.url());
    if (url.pathname === "/api/prep/humblelowkey") requests.push(url.searchParams.get("tc") ?? "all");
  });
  await page.goto("/prep");
  await page.getByRole("textbox", { name: "Chess.com opponent username" }).fill("humblelowkey");
  for (const [index, format] of (["rapid", "blitz", "rapid"] as const).entries()) {
    await page.getByRole("button", { name: "Scout opponent filters" }).click();
    await page.getByTestId(`tc-filter-${format}`).click();
    const responsePromise = page.waitForResponse(response => {
      const url = new URL(response.url());
      return url.pathname === "/api/prep/humblelowkey" && url.searchParams.get("tc") === format;
    }, { timeout: 40_000 });
    await page.getByRole("button", { name: "Run scout", exact: true }).click();
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Scout opponent filters" })).toBeFocused();
    const response = await responsePromise;
    const report = await response.json();
    expect(response.ok(), JSON.stringify(report)).toBe(true);
    expect(Object.entries(report.opponent.timeControlSplit).filter(([, value]) => (value as { games: number }).games > 0).map(([key]) => key)).toEqual([format]);
    await expect(page.getByTestId("scout-active-scope")).toHaveText(`Chess.com · ${format === "rapid" ? "Rapid" : "Blitz"}`);
    expect(requests).toHaveLength(index + 1);
    if (index === 2) expect(report._cached).toBe(true);
    outcomes.push({ format, status: response.status(), cached: report._cached, games: report.dataQuality.parsed, record: report.opponent.record });
  }
  expect(requests).toEqual(["rapid", "blitz", "rapid"]);
  if (testInfo.project.name === "mobile-chromium") {
    await page.evaluate(() => document.fonts.ready);
    const lineCount = await page.locator("#scout-report-title").evaluate(element => {
      const range = document.createRange(); range.selectNodeContents(element);
      return new Set(Array.from(range.getClientRects()).map(rect => Math.round(rect.top))).size;
    });
    expect(lineCount).toBe(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.setViewportSize({ width: 390, height: 1400 });
    await page.screenshot({ path: `${artifacts}/mobile-390-live-completed-report.png` });
    await page.getByTestId("scout-score-metric").screenshot({ path: `${artifacts}/mobile-390-live-score-record.png` });
  }
  writeFileSync(`${artifacts}/${testInfo.project.name}-live-results.json`, JSON.stringify(outcomes, null, 2));
});
