import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { scoutFixFixture } from "../tests/fixtures/scout-four-fixes";
import { createActiveScoutRequest, scoutRequestCacheKey } from "../shared/scoutRequest";
import type { ScoutFormatFilter, ScoutReportV3 } from "../shared/prepTypes";

const artifacts = "/home/ubuntu/scout-audit-qa";
mkdirSync(artifacts, { recursive: true });

async function controlledReports(page: Page, gated = false) {
  const requests: Array<{ username: string; format: ScoutFormatFilter; cached: boolean }> = [];
  const cache = new Map<string, ScoutReportV3>();
  const pending: Array<() => void> = [];
  await page.route("**/api/prep/**", async route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/saved")) { await route.fulfill({ json: { reports: [] } }); return; }
    const username = decodeURIComponent(url.pathname.split("/").at(-1)!);
    const format = (url.searchParams.get("tc") ?? "all") as ScoutFormatFilter;
    const key = `${username}:${format}`;
    const cached = cache.has(key);
    requests.push({ username, format, cached });
    if (gated && !cached) await new Promise<void>(resolve => pending.push(resolve));
    if (!cached) {
      const report = scoutFixFixture("chesscom", format).report;
      const request = createActiveScoutRequest({ platform: "chesscom", displayUsername: username, format });
      report.opponent.username = username;
      report.reportSnapshot = { ...report.reportSnapshot!, id: scoutRequestCacheKey(request), activeRequest: request };
      report.opponent.record = { white: { w: 7, d: 1, l: 7 }, black: { w: 7, d: 1, l: 7 } };
      cache.set(key, report);
    }
    await route.fulfill({ json: cache.get(key) });
  });
  return { requests, release: () => pending.shift()?.(), cache };
}

async function choose(page: Page, format: ScoutFormatFilter) {
  await page.getByRole("button", { name: "Scout opponent filters" }).click();
  await page.getByTestId(`tc-filter-${format}`).click();
  await expect(page.getByRole("menu")).toBeVisible();
}

async function assertClosedAndFocused(page: Page, afterNavigation = false) {
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Scout opponent filters" })).toHaveAttribute("aria-expanded", "false");
  if (!afterNavigation) {
    await expect(page.getByRole("button", { name: "Scout opponent filters" })).toBeFocused();
    return;
  }
  // App's existing RouteFocusManager may subsequently focus visible main content.
  // Do not fight that accessible navigation handoff or accept focus in a hidden menu/body.
  await expect.poll(() => page.evaluate(() => {
    const element = document.activeElement;
    if (!element || (element.id !== "main-content" && element.getAttribute("aria-label") !== "Scout opponent filters")) return false;
    const box = element.getBoundingClientRect();
    return element.isConnected && box.width > 0 && box.height > 0 && !element.closest('[aria-hidden="true"]');
  })).toBe(true);
}

function captureErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", error => {
    if (error.message === "WebSocket closed without opened." && error.stack?.includes("/@vite/client:")) return;
    errors.push(error.message);
  });
  return errors;
}

test("Run scout closes filters before Rapid/Blitz finish, including a cached format", async ({ page }) => {
  const errors = captureErrors(page);
  const controls = await controlledReports(page, true);
  await page.goto("/prep");
  await page.getByRole("textbox", { name: "Chess.com opponent username" }).fill("humblelowkey");
  for (const [index, format] of (["rapid", "blitz", "rapid"] as const).entries()) {
    await choose(page, format);
    await page.getByRole("button", { name: "Run scout", exact: true }).click();
    await assertClosedAndFocused(page);
    await expect.poll(() => controls.requests.length).toBe(index + 1);
    if (index < 2) {
      await expect(page.getByRole("status").filter({ hasText: `Building report for humblelowkey · Chess.com · ${format === "rapid" ? "Rapid" : "Blitz"}` })).toBeVisible();
      await expect(page.getByTestId("scout-active-scope")).toHaveCount(0);
      controls.release();
    }
    await expect(page.getByTestId("scout-active-scope")).toHaveText(`Chess.com · ${format === "rapid" ? "Rapid" : "Blitz"}`);
    await expect(page.getByText(`30 ${format}`, { exact: true })).toBeVisible();
    await assertClosedAndFocused(page, true);
  }
  expect(controls.requests).toEqual([
    { username: "humblelowkey", format: "rapid", cached: false },
    { username: "humblelowkey", format: "blitz", cached: false },
    { username: "humblelowkey", format: "rapid", cached: true },
  ]);
  expect(errors).toEqual([]);
});

for (const key of ["Enter", "Space"] as const) {
  test(`keyboard ${key} runs exactly one scout and restores visible focus`, async ({ page }) => {
    const errors = captureErrors(page);
    const controls = await controlledReports(page, true);
    await page.goto("/prep");
    await page.getByRole("textbox", { name: "Chess.com opponent username" }).fill("humblelowkey");
    await choose(page, "rapid");
    await page.getByRole("button", { name: "Run scout", exact: true }).focus();
    await page.keyboard.press(key);
    await assertClosedAndFocused(page);
    await expect.poll(() => controls.requests.length).toBe(1);
    await expect(page.getByRole("status").filter({ hasText: /Building report for .*Rapid/ })).toBeVisible();
    controls.release();
    await expect(page.getByTestId("scout-active-scope")).toHaveText("Chess.com · Rapid");
    expect(controls.requests).toHaveLength(1);
    await assertClosedAndFocused(page, true);
    expect(errors).toEqual([]);
  });
}

for (const theme of ["light", "dark"] as const) {
  test(`score labels and full report handles fit supported widths in ${theme} mode`, async ({ page }, testInfo) => {
    const errors = captureErrors(page);
    await page.addInitScript(value => localStorage.setItem("theme", value), theme);
    await controlledReports(page);
    const widths = testInfo.project.name === "mobile-chromium" ? [320, 390, 430] : [1280];
    for (const width of widths) {
      await page.setViewportSize({ width, height: 844 });
      for (const username of ["humblelowkey", "chessclubplayer1234567890"]) {
        await page.goto("/prep");
        await page.getByRole("textbox", { name: "Chess.com opponent username" }).fill(username);
        await choose(page, "rapid");
        await page.getByRole("button", { name: "Run scout", exact: true }).click();
        await expect(page.getByTestId("scout-active-scope")).toHaveText("Chess.com · Rapid");
        await assertClosedAndFocused(page, true);
        const title = page.locator("#scout-report-title");
        await expect(title).toHaveText(username);
        await page.evaluate(() => document.fonts.ready);
        const layout = await title.evaluate(element => {
          const range = document.createRange(); range.selectNodeContents(element);
          const lines = new Set(Array.from(range.getClientRects()).map(rect => Math.round(rect.top)));
          const box = element.getBoundingClientRect();
          const style = getComputedStyle(element);
          return { lines: lines.size, left: box.left, right: box.right, unclipped: element.scrollWidth <= element.clientWidth, fontSize: style.fontSize, fontFamily: style.fontFamily, textOverflow: style.textOverflow };
        });
        expect(layout.left).toBeGreaterThanOrEqual(0);
        expect(layout.right).toBeLessThanOrEqual(width);
        expect(layout.unclipped).toBe(true);
        expect(layout.textOverflow).not.toBe("ellipsis");
        if (username === "humblelowkey" && width === 390) expect(layout.lines).toBe(1);
        if (width === 1280) { expect(layout.fontSize).toBe("48px"); expect(layout.fontFamily).toContain("Clash Display"); }
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        const score = page.getByText("Score %", { exact: true }).first().locator("..");
        await expect(score).toContainText("50%");
        await expect(score).toContainText("14–2–14 (W–D–L)");
        await expect(page.getByText("Opponent win rate", { exact: true })).toHaveCount(0);
        if (width === 390 && username === "humblelowkey") {
          await page.setViewportSize({ width, height: 1400 });
          await page.screenshot({ path: `${artifacts}/mobile-390-${theme}-completed-report.png` });
          await score.screenshot({ path: `${artifacts}/mobile-390-${theme}-score-record.png` });
        }
      }
    }
    expect(errors).toEqual([]);
  });
}
