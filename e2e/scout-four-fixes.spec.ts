import { mkdirSync, writeFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { Chess } from "chess.js";
import { scoutFixFixture } from "../tests/fixtures/scout-four-fixes";
import { resolveAnalysisWorkspace } from "../server/prep/analysisResolver";
import type { AnalysisLaunchSubject, Provider, ScoutFormatFilter } from "../shared/prepTypes";

const artifacts = "/home/ubuntu/scout-qa";
mkdirSync(artifacts, { recursive: true });

async function fixtures(page: Page, delay = false) {
  await page.route("**/api/prep/**", async route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/analysis/resolve")) {
      const subject = route.request().postDataJSON().subject as AnalysisLaunchSubject;
      const match = subject.reportCacheKey.match(/v5:(chesscom|lichess):[^:]+:f([^:]+):/);
      const provider = (match?.[1] ?? "chesscom") as Provider;
      const filter = match?.[2].includes("+") ? "all" : (match?.[2] ?? "all") as ScoutFormatFilter;
      const cached = scoutFixFixture(provider, filter);
      const outcome = resolveAnalysisWorkspace({ subject, report: cached.report, snapshot: cached.analysisSnapshot, reportCreatedAt: cached.analysisSnapshot.createdAt });
      await route.fulfill({ status: outcome.ok ? 200 : 400, json: outcome });
      return;
    }
    if (url.pathname.endsWith("/saved")) { await route.fulfill({ json: { reports: [] } }); return; }
    const provider = (url.searchParams.get("provider") ?? "chesscom") as Provider;
    const filter = (url.searchParams.get("tc") ?? "all") as ScoutFormatFilter;
    if (delay) await new Promise(resolve => setTimeout(resolve, filter === "rapid" ? 600 : 100));
    await route.fulfill({ json: scoutFixFixture(provider, filter).report }).catch(() => { /* Superseded browser requests may already be cancelled. */ });
  });
  // Third-party embed rendering is not needed to verify our trusted FEN contract.
  await page.route("https://lichess.org/analysis/**", route => route.fulfill({ contentType: "text/html", body: "<p>Controlled embed response</p>" }));
}

async function submit(page: Page, filter: ScoutFormatFilter, provider?: Provider) {
  await page.getByRole("button", { name: "Scout opponent filters" }).click();
  if (provider) await page.getByRole("menuitemradio", { name: provider === "lichess" ? "Lichess" : "Chess.com", exact: true }).click();
  await page.getByTestId(`tc-filter-${filter}`).click();
  await page.getByRole("button", { name: "Run scout", exact: true }).click();
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Scout opponent filters" })).toBeFocused();
}

function expectedFen(sans: string[]) { const chess = new Chess(); for (const san of sans) chess.move(san); return chess.fen(); }

async function notationContrast(locator: Locator) {
  return locator.evaluate(element => {
    const canvas = document.createElement("canvas"); canvas.width = 1; canvas.height = 1;
    const context = canvas.getContext("2d")!;
    const rgba = (css: string) => { context.clearRect(0, 0, 1, 1); context.fillStyle = css; context.fillRect(0, 0, 1, 1); return [...context.getImageData(0, 0, 1, 1).data].map((value, index) => index === 3 ? value / 255 : value); };
    const ancestors: Element[] = []; for (let current: Element | null = element; current; current = current.parentElement) ancestors.unshift(current);
    let background = [255, 255, 255];
    for (const ancestor of ancestors) { const color = rgba(getComputedStyle(ancestor).backgroundColor); background = background.map((value, index) => color[index] * color[3] + value * (1 - color[3])); }
    const color = rgba(getComputedStyle(element).color);
    const foreground = background.map((value, index) => color[index] * color[3] + value * (1 - color[3]));
    const luminance = (rgb: number[]) => rgb.map(value => { const s = value / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
    const a = luminance(foreground); const b = luminance(background);
    return { ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05), foreground, background, text: element.textContent };
  });
}

test("scouting All → Rapid → Blitz → All and provider changes resolve without reload", async ({ page }) => {
  await fixtures(page);
  await page.goto("/prep/humblelowkey?provider=chesscom&tc=all");
  await expect(page.getByTestId("scout-active-scope")).toHaveText("Chess.com · All formats");
  await expect(page.getByText("30 blitz", { exact: true })).toBeVisible();
  await submit(page, "rapid");
  await expect(page.getByTestId("scout-active-scope")).toHaveText("Chess.com · Rapid");
  await expect(page.getByText("30 rapid", { exact: true })).toBeVisible();
  await expect(page.getByTestId("scout-lead-insight").first()).toContainText("1...c5 in 16 of 16");
  await submit(page, "blitz");
  await expect(page.getByTestId("scout-active-scope")).toHaveText("Chess.com · Blitz");
  await expect(page.getByText("30 blitz", { exact: true })).toBeVisible();
  await submit(page, "all");
  await expect(page.getByTestId("scout-active-scope")).toHaveText("Chess.com · All formats");
  await page.goBack();
  await expect(page.getByTestId("scout-active-scope")).toHaveText("Chess.com · Blitz");
  await page.goForward();
  await expect(page.getByTestId("scout-active-scope")).toHaveText("Chess.com · All formats");
  await submit(page, "rapid", "lichess");
  await expect(page.getByTestId("scout-active-scope")).toHaveText("Lichess · Rapid");
  await page.reload();
  await expect(page.getByTestId("scout-active-scope")).toHaveText("Lichess · Rapid");
});

test("latest submitted selection wins while earlier format requests finish late", async ({ page }) => {
  await fixtures(page, true);
  await page.goto("/prep/humblelowkey?provider=chesscom&tc=all");
  await expect(page.getByTestId("scout-active-scope")).toHaveText("Chess.com · All formats");
  await submit(page, "rapid");
  await expect(page.getByText(/Building report for .*Rapid/)).toBeVisible();
  await expect(page.getByTestId("scout-active-scope")).toHaveCount(0);
  await submit(page, "blitz");
  await expect(page.getByTestId("scout-active-scope")).toHaveText("Chess.com · Blitz");
  await page.waitForTimeout(700); // Deliberately allow the superseded fixture response to finish.
  await expect(page.getByTestId("scout-active-scope")).toHaveText("Chess.com · Blitz");
});

test("both advertised practice positions survive supporting analysis, return, Back and refresh", async ({ page }) => {
  await fixtures(page);
  await page.goto("/prep/humblelowkey?provider=chesscom&tc=all");
  for (const [label, sans, playerColor] of [
    ["Practice after 1...d5", ["e4", "d5"], "White"],
    ["Practice after 1.d4", ["d4"], "Black"],
  ] as const) {
    await page.getByRole("button", { name: label, exact: true }).click();
    const explorer = page.locator("#opening-forecast");
    await expect(explorer.getByRole("button", { name: playerColor, exact: true })).toHaveAttribute("aria-pressed", "true");
    const fen = expectedFen([...sans]);
    await expect(explorer.locator("code")).toHaveText(fen);
    await explorer.getByRole("button", { name: /flip/i }).click();
    const orientation = playerColor === "White" ? "black" : "white";
    const launch = explorer.getByRole("link", { name: "Open supporting analysis" });
    const launchHref = await launch.getAttribute("href");
    expect(launchHref).toBeTruthy();
    await launch.click();
    await expect(page).toHaveURL(/\/prep\/analysis\?/);
    await expect(page.getByRole("heading", { name: "Analysis unavailable" })).toHaveCount(0);
    await expect(page.locator("code").filter({ hasText: fen }).first()).toBeVisible();
    const subject = JSON.parse(new URL(page.url()).searchParams.get("subject")!);
    expect(subject.playerColor).toBe(playerColor.toLowerCase());
    expect(subject.orientation).toBe(orientation);
    await page.reload();
    await expect(page.locator("code").filter({ hasText: fen }).first()).toBeVisible();
    await page.getByRole("button", { name: "Back to Matchup Prep", exact: true }).click();
    await expect(explorer.locator("code")).toHaveText(fen);
    await expect(explorer.getByRole("button", { name: playerColor, exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(explorer).toBeInViewport();
    await explorer.getByRole("link", { name: "Open supporting analysis" }).click();
    await expect(page).toHaveURL(/\/prep\/analysis\?/);
    await page.goBack();
    await expect(explorer.locator("code")).toHaveText(fen);
    await expect(explorer).toBeInViewport();
  }
});

test("notation passes rendered contrast in both themes/states and fits phone width", async ({ page }, testInfo) => {
  await fixtures(page);
  const measurements: unknown[] = [];
  for (const theme of ["light", "dark"]) {
    await page.addInitScript(value => localStorage.setItem("theme", value), theme);
    await page.goto("/prep/humblelowkey?provider=chesscom&tc=all");
    await page.getByRole("button", { name: "Practice after 1...d5", exact: true }).click();
    const explorer = page.locator("#opening-forecast");
    const candidate = explorer.getByRole("button", { name: /Your candidate: exd5/ });
    const chip = candidate.locator("span.font-mono");
    for (const state of ["default", "hover", "focus"]) {
      if (state === "default") { await page.mouse.move(0, 0); await candidate.evaluate(element => element.blur()); }
      if (state === "hover") await candidate.hover();
      if (state === "focus") { await page.mouse.move(0, 0); await page.keyboard.press("Tab"); await candidate.focus(); expect(await candidate.evaluate(element => element.matches(":focus-visible"))).toBe(true); }
      await page.waitForTimeout(250); // Measure the settled rendered interaction color.
      const result = await notationContrast(chip);
      expect(result.ratio).toBeGreaterThanOrEqual(4.5);
      measurements.push({ theme, actor: "user", state, ...result });
    }
    const geometry = await candidate.evaluate(element => {
      const box = element.getBoundingClientRect();
      return { left: box.left, right: box.right, width: box.width, unclipped: [...element.querySelectorAll("span.font-mono, span.tabular-nums")].every(span => span.scrollWidth <= span.clientWidth) };
    });
    expect(geometry.left).toBeGreaterThanOrEqual(0);
    expect(geometry.right).toBeLessThanOrEqual(page.viewportSize()!.width);
    expect(geometry.unclipped).toBe(true);
    await candidate.click();
    const opponent = explorer.getByRole("button", { name: /humblelowkey's tendency: Qxd5/ });
    for (const state of ["default", "hover", "focus"]) {
      if (state === "default") { await page.mouse.move(0, 0); await opponent.evaluate(element => element.blur()); }
      if (state === "hover") await opponent.hover();
      if (state === "focus") { await page.mouse.move(0, 0); await page.keyboard.press("Tab"); await opponent.focus(); expect(await opponent.evaluate(element => element.matches(":focus-visible"))).toBe(true); }
      await page.waitForTimeout(250);
      const result = await notationContrast(opponent.locator("span.font-mono"));
      expect(result.ratio).toBeGreaterThanOrEqual(4.5);
      measurements.push({ theme, actor: "opponent", state, ...result });
    }
    const selectedChips = explorer.locator('[aria-label="Current legal move sequence"] button.font-mono');
    await expect(selectedChips).toHaveCount(3);
    for (const chip of await selectedChips.all()) {
      const result = await notationContrast(chip); expect(result.ratio).toBeGreaterThanOrEqual(4.5); measurements.push({ theme, state: "selected", ...result });
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.getByRole("button", { name: "Practice after 1...d5", exact: true }).click();
    await expect(explorer.locator("code")).toHaveText(expectedFen(["e4", "d5"]));
    await page.locator("#scout-brief").locator("..").screenshot({ path: `${artifacts}/${testInfo.project.name}-${theme}-lead.png`, style: '[data-testid="matchup-prep-topbar"] { visibility: hidden !important; }' });
    await explorer.screenshot({ path: `${artifacts}/${testInfo.project.name}-${theme}-explorer.png`, style: '[data-testid="matchup-prep-topbar"] { visibility: hidden !important; }' });
  }
  writeFileSync(`${artifacts}/${testInfo.project.name}-contrast.json`, JSON.stringify(measurements, null, 2));
});

test("zero eligible games and provider errors retain the submitted scope, never the old report", async ({ page }) => {
  await fixtures(page);
  await page.route("**/api/prep/**", async route => {
    const url = new URL(route.request().url());
    if (url.searchParams.get("tc") === "rapid") {
      const report = scoutFixFixture("chesscom", "rapid").report;
      report.dataQuality.parsed = 0;
      report.opponent.timeControlSplit = {};
      await route.fulfill({ json: report });
    } else if (url.searchParams.get("tc") === "blitz") {
      await route.fulfill({ status: 504, json: { error: "UPSTREAM_TIMEOUT", message: "Controlled provider timeout" } });
    } else await route.fallback();
  });
  await page.goto("/prep/humblelowkey?provider=chesscom&tc=all");
  await expect(page.getByTestId("scout-active-scope")).toHaveText("Chess.com · All formats");
  await submit(page, "rapid");
  await expect(page.getByText("No eligible games were found for this requested format.")).toBeVisible();
  await expect(page.getByText("humblelowkey · Chess.com · Rapid", { exact: true })).toBeVisible();
  await expect(page.getByTestId("scout-active-scope")).toHaveCount(0);
  await submit(page, "blitz");
  await expect(page.getByText("The chess provider took too long to respond. Please retry your report.")).toBeVisible();
  await expect(page.getByText("humblelowkey · Chess.com · Blitz", { exact: true })).toBeVisible();
  await expect(page.getByTestId("scout-active-scope")).toHaveCount(0);
});

test("analysis failures retain exact FEN, Copy FEN, retry and explorer return", async ({ page, context }) => {
  await fixtures(page);
  let fail = true;
  await page.route("**/api/prep/analysis/resolve", async route => {
    if (fail) await route.fulfill({ status: 503, json: { ok: false, error: "report_not_found", message: "Controlled unavailable analysis" } });
    else await route.fallback();
  });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/prep/humblelowkey?provider=chesscom&tc=all");
  await page.getByRole("button", { name: "Practice after 1...d5", exact: true }).click();
  const fen = expectedFen(["e4", "d5"]);
  await page.locator("#opening-forecast").getByRole("link", { name: "Open supporting analysis" }).click();
  await expect(page.getByRole("heading", { name: "Analysis unavailable" })).toBeVisible();
  await expect(page.locator("code")).toHaveText(fen);
  await expect(page.getByText("Selected position retained · White to move")).toBeVisible();
  await page.getByRole("button", { name: "Copy FEN", exact: true }).click();
  await expect(page.getByRole("button", { name: "Copied", exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(fen);
  fail = false;
  await page.getByRole("button", { name: "Retry supporting analysis", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Analysis unavailable" })).toHaveCount(0);
  await expect(page.locator("code").filter({ hasText: fen }).first()).toBeVisible();
  await page.getByRole("button", { name: "Back to Matchup Prep", exact: true }).click();
  await expect(page.locator("#opening-forecast code")).toHaveText(fen);
});

test("Lichess analysis preserves the full branch, selected ply and independently flipped orientation", async ({ page }) => {
  await fixtures(page);
  await page.goto("/prep/humblelowkey?provider=lichess&tc=all");
  await page.getByRole("button", { name: "Practice after 1...d5", exact: true }).click();
  const explorer = page.locator("#opening-forecast");
  await explorer.getByRole("button", { name: /Your candidate: exd5/ }).click();
  await explorer.getByRole("button", { name: "Previous move", exact: true }).click();
  await explorer.getByRole("button", { name: "Flip board orientation", exact: true }).click();
  const fen = expectedFen(["e4", "d5"]);
  await expect(explorer.locator("code")).toHaveText(fen);
  await explorer.getByRole("link", { name: "Open supporting analysis" }).click();
  const analysisUrl = page.url();
  const subject = JSON.parse(new URL(analysisUrl).searchParams.get("subject")!);
  expect(subject).toMatchObject({ playerColor: "white", orientation: "black", reportRecovery: { provider: "lichess", format: "all" } });
  await expect(page.locator("code").filter({ hasText: fen }).first()).toBeVisible();
  await page.goBack();
  await expect(explorer.locator("code")).toHaveText(fen);
  await expect(explorer.getByRole("button", { name: "Flip board orientation" })).toHaveAttribute("aria-pressed", "true");
  await explorer.getByRole("button", { name: "Next move", exact: true }).click();
  await expect(explorer.locator("code")).toHaveText(expectedFen(["e4", "d5", "exd5"]));
  // Copied link in a fresh tab must not depend on the report's in-memory component.
  const copied = await page.context().newPage();
  await fixtures(copied);
  await copied.goto(analysisUrl);
  await expect(copied.locator("code").filter({ hasText: fen }).first()).toBeVisible();
  await copied.close();
});
