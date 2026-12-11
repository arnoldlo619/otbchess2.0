import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import fs from "node:fs";
import type { DirectorState } from "../client/src/lib/directorState";
import type { Player } from "../client/src/lib/tournamentData";
import type { TournamentConfig } from "../client/src/lib/tournamentRegistry";

/** Private UI fixtures only: all APIs and SSE are intercepted. Local director
 * access is synthetic, not authentication. Automatic saves are acknowledged only
 * in memory; no registration, real event, database, or provider write is allowed.
 * Mobile coverage is a 390px Chromium viewport, not physical-device proof. */
const evidenceDir = "/home/ubuntu/players-roster-header-qa";
const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? "http://127.0.0.1:3000";
const config: TournamentConfig = {
  id: "private-roster-header-fixture", name: "Riverside Rapid — Private QA",
  inviteCode: "QA-ROSTER", directorCode: "PRIVATE-LOCAL-ONLY", venue: "Private fixture hall",
  date: "2026-12-06", description: "Isolated roster-header UI fixture", format: "swiss",
  rounds: 5, maxPlayers: 16, timeBase: 10, timeIncrement: 5, timePreset: "10+5",
  ratingSystem: "chess.com", ratingType: "rapid", createdAt: "2026-12-06T00:00:00.000Z",
};
const players: Player[] = [
  { id: "qa-ada", name: "Ada Lane", username: "qa-ada", elo: 1500 },
  { id: "qa-zoe", name: "Zoe Reed", username: "qa-zoe", elo: 2100 },
  { id: "qa-ben", name: "Ben Cruz", username: "qa-ben", elo: 1800 },
  { id: "qa-mira", name: "Mira Shah", username: "qa-mira", elo: 1650 },
].map(player => ({ ...player, country: "US", platform: "chesscom", points: 0,
  wins: 0, draws: 0, losses: 0, buchholz: 0, colorHistory: [] }));
const nameOrder = ["Ada Lane", "Ben Cruz", "Mira Shah", "Zoe Reed"];
const eloOrder = ["Zoe Reed", "Ben Cruz", "Mira Shah", "Ada Lane"];
const playerNames = /^(Ada Lane|Ben Cruz|Mira Shah|Zoe Reed)$/;
type Scenario = { name: string; width: number; theme: "light" | "dark"; empty?: boolean; active?: boolean; confirmAdd?: boolean; home?: boolean; start?: boolean };
type Fixture = { page: Page; roster: Locator; header: Locator; intake: Locator; savedState: () => DirectorState; captures: Capture[] };
type Capture = { method: string; pathname: string };

function fixtureState(scenario: Scenario): DirectorState {
  return {
    tournamentId: config.id, tournamentName: config.name, format: "swiss", totalRounds: 5,
    players: scenario.empty ? [] : structuredClone(players), currentRound: scenario.active ? 1 : 0,
    status: scenario.active ? "in_progress" : "registration", roundMinutes: 25,
    config: { ...config, directorCode: "" }, timeBase: 10, timeIncrement: 5,
    timePreset: "10+5", ratingSystem: "chess.com", ratingType: "rapid", maxPlayers: 16,
    rounds: scenario.active ? [{ number: 1, status: "in_progress", games: [
      { id: "qa-board-1", round: 1, board: 1, whiteId: "qa-zoe", blackId: "qa-ada", result: "*" },
      { id: "qa-board-2", round: 1, board: 2, whiteId: "qa-ben", blackId: "qa-mira", result: "*" },
    ] }] : [],
  };
}

async function withFixture(browser: Browser, scenario: Scenario, run: (fixture: Fixture) => Promise<void>) {
  fs.mkdirSync(evidenceDir, { recursive: true });
  const context = await browser.newContext({
    baseURL, viewport: { width: scenario.width, height: scenario.width === 390 ? 844 : 1000 },
    hasTouch: scenario.width === 390, reducedMotion: "reduce", serviceWorkers: "block",
    colorScheme: scenario.theme,
  });
  const page = await context.newPage();
  const errors: { message: string; stack?: string }[] = [];
  const captures: Capture[] = [];
  const unexpectedWrites: Capture[] = [];
  let state = fixtureState(scenario);
  let revision = 1;
  page.on("pageerror", error => errors.push({ message: error.message, stack: error.stack }));
  await context.route("**/api/**", async route => {
    const request = route.request();
    const method = request.method();
    const pathname = new URL(request.url()).pathname;
    captures.push({ method, pathname });
    const json = (payload: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(payload) });
    if (pathname === "/api/auth/me") return json({ error: "private_anonymous_fixture" }, 401);
    if (["/api/client-errors", "/api/operational-metrics", "/api/send"].includes(pathname)) return json({ ok: true, fixtureCapturedOnly: true });
    if (scenario.confirmAdd && method === "GET" && pathname === "/api/chess/player/qa-confirm") {
      return json({ username: "qa-confirm", name: "Casey Confirm", country: "https://api.chess.com/pub/country/us",
        stats: { chess_rapid: { last: { rating: 1720 } }, chess_blitz: { last: { rating: 1680 } } } });
    }
    if (pathname === `/api/tournament/${config.id}/state`) {
      if (method === "GET") return json({ state, revision, updatedAt: config.createdAt });
      if (method === "PUT") {
        // Autosaves are memory-only. Permit exactly the synthetic confirmation
        // addition in its opt-in cases; all other event mutations still fail.
        const body = request.postDataJSON() as { state: DirectorState };
        if (JSON.stringify(body.state) !== JSON.stringify(state)) {
          const added = body.state.players.at(-1);
          const expected = { ...state, players: [...state.players, added] };
          if (scenario.confirmAdd && state.players.length === 0 && added?.username === "qa-confirm"
            && added.elo === 1720 && JSON.stringify(body.state) === JSON.stringify(expected)) state = body.state;
          else if (scenario.start && state.status === "registration" && body.state.status === "in_progress"
            && body.state.currentRound === 1 && body.state.rounds.length === 1
            && body.state.rounds[0].games.length === players.length / 2
            && JSON.stringify(body.state) === JSON.stringify({ ...state, rounds: body.state.rounds, currentRound: 1, status: "in_progress" })) state = body.state;
          else unexpectedWrites.push({ method, pathname });
        }
        return json({ ok: true, state, revision: ++revision, fixtureCapturedOnly: true });
      }
    }
    if (scenario.start && method === "POST" && pathname === `/api/tournament/${config.id}/start`) {
      return json({ ok: true, fixtureCapturedOnly: true });
    }
    if (method !== "GET") {
      unexpectedWrites.push({ method, pathname });
      return json({ error: "unhandled_private_fixture_write" }, 501);
    }
    if (pathname === `/api/tournament/${config.id}/players`) return json({ players: state.players });
    if (pathname.endsWith("/live-state")) return json({ ...state, revision });
    if (pathname.endsWith("/meta")) return json({ ...config, tournamentName: config.name });
    if (pathname.endsWith("/timer")) return json({ status: "idle" });
    if (pathname.endsWith("/public")) return json({ isPublic: false });
    if (pathname.endsWith("/broadcast")) return json({ boards: [], statuses: [] });
    return json({ tournaments: [], clubs: [], events: [], items: [], players: [], event: null });
  });
  await context.addInitScript(({ theme, config, state }) => {
    localStorage.setItem("theme", theme);
    localStorage.setItem("otb-tournament-registry-v1", JSON.stringify([config]));
    localStorage.setItem("otb-director-sessions-v1", JSON.stringify([{ tournamentId: config.id, grantedAt: new Date().toISOString() }]));
    localStorage.setItem(`otb-director-state-v3-${config.id}`, JSON.stringify({
      schemaVersion: 3, savedAt: new Date().toISOString(), state, serverRevision: 1, pendingServerSave: false,
    }));
    // No real SSE transport leaves this isolated context.
    class FixtureEventSource extends EventTarget {
      static CONNECTING = 0; static OPEN = 1; static CLOSED = 2;
      readyState = 1;
      onopen: ((event: Event) => void) | null = null;
      onerror: ((event: Event) => void) | null = null;
      onmessage: ((event: MessageEvent) => void) | null = null;
      constructor(public url: string) { super(); setTimeout(() => this.onopen?.(new Event("open")), 0); }
      close() { this.readyState = 2; }
    }
    Object.defineProperty(window, "EventSource", { configurable: true, value: FixtureEventSource });
  }, { theme: scenario.theme, config, state });
  try {
    await page.goto(`/tournament/${config.id}/manage`);
    await expect(page.getByRole("heading", { name: config.name, exact: true })).toBeVisible();
    if (!scenario.home) await page.getByRole("button", { name: /^Players(?: \d+)?$/ }).filter({ visible: true }).click();
    if (scenario.theme === "dark") await expect(page.locator("html")).toHaveClass(/\bdark\b/);
    else await expect(page.locator("html")).not.toHaveClass(/\bdark\b/);
    const roster = page.locator("section[data-director-player-roster]");
    const header = roster.locator("header[data-director-player-roster-header]");
    const intake = page.locator("section[data-director-player-intake]");
    await run({ page, roster, header, intake, savedState: () => state, captures });
    await assertNoOverflow(page);
    // Exclude only the known local HMR error, with its exact message and stack.
    expect(errors.filter(error => !(error.message === "WebSocket closed without opened." && error.stack?.includes("/@vite/client:")))).toEqual([]);
    expect(unexpectedWrites).toEqual([]);
  } finally {
    fs.writeFileSync(`${evidenceDir}/${scenario.name}-evidence.json`, JSON.stringify({
      mode: "private intercepted APIs and synthetic local access only; not production auth/database/SSE or physical-device proof",
      viewportWidth: scenario.width, theme: scenario.theme, errors, captures, unexpectedWrites,
    }, null, 2) + "\n");
    await context.close();
  }
}

async function assertNoOverflow(page: Page) {
  expect(await page.evaluate(() => ({ width: innerWidth, document: document.documentElement.scrollWidth, body: document.body.scrollWidth })))
    .toEqual({ width: page.viewportSize()!.width, document: page.viewportSize()!.width, body: page.viewportSize()!.width });
  for (const element of [page.locator("section[data-director-player-roster]"), page.locator("header[data-director-player-roster-header]")]) {
    if (!await element.count()) continue;
    const box = (await element.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width + 1);
  }
}

async function assertHeader({ page, roster, header, intake }: Fixture, count: number, registration: boolean) {
  await expect(roster).toBeVisible();
  await expect(roster).toHaveAttribute("aria-labelledby", "director-player-roster-title");
  await expect(page.getByRole("region", { name: "Roster", exact: true })).toHaveCount(1);
  await expect(header).toBeVisible();
  await expect(page.locator("header[data-director-player-roster-header]")).toHaveCount(1);
  const title = header.getByRole("heading", { name: "Roster", level: 2, exact: true });
  await expect(title).toHaveAttribute("id", "director-player-roster-title");
  await expect(page.getByRole("heading", { name: "Roster", exact: true })).toHaveCount(1);
  const rosterCount = header.getByText(`${count}/${count}`, { exact: true });
  await expect(rosterCount).toBeVisible();
  const titleBox = (await title.boundingBox())!;
  const countBox = (await rosterCount.boundingBox())!;
  expect(Math.abs((titleBox.y + titleBox.height / 2) - (countBox.y + countBox.height / 2))).toBeLessThan(24);
  expect(countBox.x).toBeGreaterThanOrEqual(titleBox.x + titleBox.width);
  const sort = header.getByRole("group", { name: "Sort roster", exact: true });
  await expect(sort).toBeVisible();
  await expect(page.getByRole("group", { name: "Sort roster", exact: true })).toHaveCount(1);
  await expect(sort.getByRole("button")).toHaveCount(4);
  for (const name of [/^Rank$/, /^Points$/, /^ELO$/i, /^Name$/]) {
    const control = sort.getByRole("button", { name });
    await expect(control).toBeVisible();
    await expect(control).toHaveAttribute("aria-pressed", name.test("Rank") ? "true" : "false");
    expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  await expect(roster.getByRole("heading", { name: "Add player", exact: true })).toHaveCount(0);
  const edit = header.getByRole("button", { name: "Edit players", exact: true });
  await expect(intake.getByRole("button", { name: /^(Edit players|Finish editing players)$/ })).toHaveCount(0);
  if (registration && count > 0) {
    await expect(edit).toBeVisible();
    await expect(edit).toHaveText("");
    await expect(edit).toHaveAttribute("aria-pressed", "false");
    const editBox = (await edit.boundingBox())!;
    const downloadBox = (await header.getByRole("button", { name: "Download player roster as CSV", exact: true }).boundingBox())!;
    expect(editBox.width).toBe(44);
    expect(editBox.height).toBe(44);
    expect(editBox.x).toBeGreaterThanOrEqual(downloadBox.x + downloadBox.width);
    expect(Math.abs(editBox.y + editBox.height / 2 - downloadBox.y - downloadBox.height / 2)).toBeLessThan(2);
    await edit.focus();
    await expect(page.getByRole("tooltip", { name: "Edit players", exact: true })).toBeVisible();
    await page.keyboard.press("Enter");
    const finish = header.getByRole("button", { name: "Finish editing players", exact: true });
    await expect(finish).toHaveAttribute("aria-pressed", "true");
    const remove = roster.getByRole("button", { name: "Remove Ada Lane from the roster", exact: true }).filter({ visible: true });
    await expect(remove).toBeVisible();
    await remove.click();
    // Existing desktop/mobile copies share removal state and render portals.
    // Exercise the topmost visible confirmation; do not claim dialog a11y here.
    const dialogs = page.locator('[data-slot="alert-dialog-content"]');
    const dialog = dialogs.last();
    await expect(dialog.locator('[data-slot="alert-dialog-title"]')).toHaveText("Remove Ada Lane?");
    await dialog.locator("button").filter({ hasText: /^Keep player$/ }).click();
    await expect(dialogs).toHaveCount(0);
    await finish.click();
    await expect(edit).toHaveAttribute("aria-pressed", "false");
    await expect(roster.getByRole("button", { name: /^Remove .* from the roster$/ }).filter({ visible: true })).toHaveCount(0);
    await expect(header.getByText(`${count}/${count}`, { exact: true })).toBeVisible();
  } else {
    await expect(edit).toHaveCount(0);
  }
  if (registration) {
    await expect(intake).toBeVisible();
    await expect(intake.getByRole("form", { name: "Add a player from Chess.com", exact: true })).toBeVisible();
    const addHeading = intake.getByRole("heading", { name: "Add player", level: 2, exact: true });
    await expect(addHeading).toBeVisible();
    await expect(page.getByRole("heading", { name: "Add player", exact: true })).toHaveCount(1);
    await expect(intake.getByRole("textbox", { name: "Add player", exact: true })).toBeVisible();
    await expect(intake.getByRole("heading", { name: "Roster", exact: true })).toHaveCount(0);
    await expect(intake.getByRole("group", { name: "Sort roster", exact: true })).toHaveCount(0);
    await expect(intake.locator("section[data-director-player-roster]")).toHaveCount(0);
    await expect(roster.locator("section[data-director-player-intake]")).toHaveCount(0);
    const intakeBox = (await intake.boundingBox())!;
    const otherMethods = intake.getByRole("button", { name: "Open manual, Lichess, and CSV player options", exact: true });
    await expect(otherMethods).toHaveText("Other methods");
    const actionBox = (await otherMethods.boundingBox())!;
    const headingBox = (await addHeading.boundingBox())!;
    const inputBox = (await intake.getByRole("textbox", { name: "Add player", exact: true }).boundingBox())!;
    expect(actionBox.height).toBeGreaterThanOrEqual(44);
    expect(Math.abs(actionBox.y + actionBox.height / 2 - headingBox.y - headingBox.height / 2)).toBeLessThan(2);
    expect(actionBox.x).toBeGreaterThan(headingBox.x + headingBox.width);
    expect(intakeBox.x + intakeBox.width - actionBox.x - actionBox.width).toBeLessThan(20);
    expect(actionBox.y + actionBox.height).toBeLessThanOrEqual(inputBox.y);
    expect(await otherMethods.evaluate(el => getComputedStyle(el).borderTopWidth)).toBe("0px");
    const tooltip = page.getByRole("tooltip", { name: "Add a Lichess or manual player, or import a CSV.", exact: true });
    // Tailwind intentionally limits hover styling to hover-capable pointers.
    // Touch users keep direct modal access; keyboard focus also exposes the hint.
    if (await page.evaluate(() => matchMedia("(hover: hover)").matches)) {
      const background = await otherMethods.evaluate(el => getComputedStyle(el).backgroundColor);
      await otherMethods.hover();
      await expect.poll(() => otherMethods.evaluate(el => getComputedStyle(el).backgroundColor)).not.toBe(background);
      await expect(tooltip).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(tooltip).toHaveCount(0);
      await page.mouse.move(0, 0);
    }
    await intake.getByRole("textbox", { name: "Add player", exact: true }).focus();
    await otherMethods.focus();
    await expect(otherMethods).toBeFocused();
    await expect(tooltip).toBeVisible();
    await expect(otherMethods).toHaveAttribute("aria-describedby", await tooltip.getAttribute("id") as string);
    const tooltipBox = (await page.locator('[data-slot="tooltip-content"]').boundingBox())!;
    expect(tooltipBox.x).toBeGreaterThanOrEqual(0);
    expect(tooltipBox.x + tooltipBox.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    await page.screenshot({ path: `${evidenceDir}/other-methods-hover-${page.viewportSize()!.width}-${await page.locator("html").evaluate(el => el.classList.contains("dark") ? "dark" : "light")}.png` });
    await page.keyboard.press("Escape");
    await expect(tooltip).toHaveCount(0);
    await page.keyboard.press("Enter");
    const modal = page.locator(".modal-card");
    await expect(modal).toBeVisible();
    await expect(tooltip).toHaveCount(0);
    for (const name of ["Lichess", "Manual", "Import CSV"]) {
      await expect(modal.getByRole("button", { name, exact: true })).toBeVisible();
    }
    await page.keyboard.press("Escape");
    await expect(modal).toHaveCount(0);
    expect(intakeBox.y + intakeBox.height).toBeLessThanOrEqual((await roster.boundingBox())!.y + 1);
  } else {
    await expect(intake).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Add player", exact: true })).toHaveCount(0);
    await expect(header.getByRole("textbox", { name: "Search name, username, ELO", exact: true })).toBeVisible();
  }
}

const visibleNames = (roster: Locator) => roster.getByText(playerNames, { exact: true }).filter({ visible: true });
async function assertSorting({ page, roster, header }: Fixture) {
  const sort = header.getByRole("group", { name: "Sort roster", exact: true });
  const name = sort.getByRole("button", { name: "Name", exact: true });
  await name.click();
  await expect(name).toHaveAttribute("aria-pressed", "true");
  await expect(sort.locator('[aria-pressed="true"]')).toHaveCount(1);
  await expect(visibleNames(roster)).toHaveText(nameOrder);
  await assertNoOverflow(page);
  await name.click();
  await expect(visibleNames(roster)).toHaveText([...nameOrder].reverse());
  const elo = sort.getByRole("button", { name: /^ELO$/i });
  await elo.click();
  await expect(elo).toHaveAttribute("aria-pressed", "true");
  await expect(name).toHaveAttribute("aria-pressed", "false");
  await expect(sort.locator('[aria-pressed="true"]')).toHaveCount(1);
  await expect(visibleNames(roster)).toHaveText(eloOrder);
  // Visible player rows/cards are below, and owned by, the list section.
  const first = (await visibleNames(roster).first().boundingBox())!;
  const headerBox = (await header.boundingBox())!;
  expect(first.y).toBeGreaterThanOrEqual(headerBox.y + headerBox.height);
}

const registrationCases: Scenario[] = [
  { name: "desktop-light-registration-populated", width: 1440, theme: "light" },
  { name: "desktop-dark-registration-empty", width: 1440, theme: "dark", empty: true },
  { name: "mobile390-registration-populated", width: 390, theme: "light" },
  { name: "mobile390-dark-registration-populated", width: 390, theme: "dark" },
];
for (const [width, theme] of [[1440, "light"], [390, "dark"]] as const) {
  test(`Explicit roster confirmation: ${width}px ${theme}`, async ({ browser }) => {
    const scenario: Scenario = { name: `confirm-add-${width}-${theme}`, width, theme, empty: true, confirmAdd: true };
    await withFixture(browser, scenario, async ({ page, roster, header, intake, savedState }) => {
      const input = intake.getByRole("textbox", { name: "Add player", exact: true });
      await input.fill("qa-confirm");
      await intake.getByRole("button", { name: "Look up", exact: true }).click();
      const match = intake.locator("[data-director-prestart-player-match]");
      await expect(match.getByText("Casey Confirm", { exact: true })).toBeVisible();
      const confirm = match.getByRole("button", { name: "Add to roster", exact: true });
      await expect(confirm).toBeVisible();
      await expect(header.getByText("0/0", { exact: true })).toBeVisible();
      expect(savedState().players).toHaveLength(0);
      const box = (await confirm.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(44);
      await assertNoOverflow(page);
      await page.screenshot({ path: `${evidenceDir}/confirm-add-${width}-${theme}-before.png`, fullPage: true });
      if (width === 390) await confirm.tap();
      else { await confirm.focus(); await page.keyboard.press("Enter"); }
      await expect(roster.getByText("Casey Confirm", { exact: true }).filter({ visible: true })).toHaveCount(1);
      await expect(header.getByText("1/1", { exact: true })).toBeVisible();
      await expect(match).toHaveCount(0);
      await expect(input).toHaveValue("");
      await expect(input).toBeFocused();
      await expect.poll(() => savedState().players.length).toBe(1);
      expect(savedState().players[0]).toMatchObject({ name: "Casey Confirm", username: "qa-confirm", elo: 1720, platform: "chesscom" });
      await input.fill("qa-confirm");
      await intake.getByRole("button", { name: "Look up", exact: true }).click();
      await expect(intake.getByRole("alert")).toHaveText("This player is already registered.");
      await expect(intake.getByRole("button", { name: "Add to roster", exact: true })).toHaveCount(0);
      await expect(header.getByText("1/1", { exact: true })).toBeVisible();
    });
  });
}
for (const scenario of registrationCases) {
  test(`Players roster header: ${scenario.name}`, async ({ browser }) => {
    await withFixture(browser, scenario, async fixture => {
      await assertHeader(fixture, scenario.empty ? 0 : players.length, true);
      if (scenario.empty) {
        await expect(fixture.roster.getByText("No players found", { exact: true })).toBeVisible();
        await expect(visibleNames(fixture.roster)).toHaveCount(0);
        await fixture.header.getByRole("button", { name: "Name", exact: true }).click();
        await expect(fixture.header.getByRole("button", { name: "Name", exact: true })).toHaveAttribute("aria-pressed", "true");
        await expect(fixture.roster.getByText("No players found", { exact: true })).toBeVisible();
      } else {
        await expect(visibleNames(fixture.roster)).toHaveCount(players.length);
        await assertSorting(fixture);
      }
      await assertNoOverflow(fixture.page);
      await fixture.intake.scrollIntoViewIfNeeded();
      await fixture.page.screenshot({ path: `${evidenceDir}/${scenario.name}.png`, fullPage: true });
    });
  });
}

test("Players roster header: mobile390-active-round-search-and-sort", async ({ browser }) => {
  const scenario: Scenario = { name: "mobile390-active-round-search-and-sort", width: 390, theme: "light", active: true };
  await withFixture(browser, scenario, async fixture => {
    const { page, roster, header } = fixture;
    await assertHeader(fixture, players.length, false);
    const search = header.getByRole("textbox", { name: "Search name, username, ELO", exact: true });
    await search.fill("qa-");
    await expect(visibleNames(roster)).toHaveCount(4);
    await assertSorting(fixture);
    for (const [query, name] of [["Zoe", "Zoe Reed"], ["qa-ben", "Ben Cruz"], ["1650", "Mira Shah"]]) {
      await search.fill(query);
      await expect(visibleNames(roster)).toHaveText([name]);
      await expect(header.getByText("1/4", { exact: true })).toBeVisible();
      await assertNoOverflow(page);
    }
    await search.fill("no-synthetic-player-matches");
    await expect(visibleNames(roster)).toHaveCount(0);
    await expect(roster.getByText("No players found", { exact: true })).toBeVisible();
    await expect(header.getByText("0/4", { exact: true })).toBeVisible();
    await search.fill("");
    await expect(visibleNames(roster)).toHaveText(eloOrder);
    await expect(header.getByText("4/4", { exact: true })).toBeVisible();
    await expect(header.getByRole("group", { name: "Sort roster", exact: true }).getByRole("button", { name: /^ELO$/i })).toHaveAttribute("aria-pressed", "true");
    await header.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${evidenceDir}/${scenario.name}.png`, fullPage: true });
  });
});

for (const [width, theme] of [[1440, "light"], [390, "dark"]] as const) {
  test(`Home Start Tournament: ${width}px ${theme}`, async ({ browser }) => {
    const scenario: Scenario = { name: `home-start-${width}-${theme}`, width, theme, home: true, start: true };
    await withFixture(browser, scenario, async ({ page, savedState, captures }) => {
      await expect(page.getByText("Check-In Roster", { exact: true })).toBeVisible();
      const nav = page.locator("header").filter({ has: page.getByRole("img", { name: "OTB Chess — Back to Home", exact: true }) });
      await expect(nav.locator("img.nav-logo")).toHaveCSS("height", "40px");
      // 40px logo + existing 8px top/bottom padding + 1px border.
      await expect(nav).toHaveCSS("height", "57px");
      const footer = page.locator("[data-director-registration-start]");
      const start = footer.getByRole("button", { name: "Start Tournament", exact: true });
      await expect(footer).toHaveCount(1);
      await expect(start).toBeEnabled();
      expect((await start.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await assertNoOverflow(page);
      await start.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${evidenceDir}/home-start-${width}-${theme}.png`, fullPage: true });
      await start.focus();
      await page.keyboard.press("Enter");
      const dialog = page.getByRole("dialog", { name: "Start tournament confirmation", exact: true });
      await expect(dialog).toBeVisible();
      expect(savedState().status).toBe("registration");
      expect(captures.filter(capture => capture.pathname.endsWith("/start"))).toHaveLength(0);
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(dialog).toHaveCount(0);
      await expect(start).toBeEnabled();
      await expect(start).toBeFocused();
      if (width === 390) await start.tap();
      else await start.click();
      await expect(dialog).toBeVisible();
      await dialog.getByRole("button", { name: "Start Tournament", exact: true }).click();
      await expect(dialog).toHaveCount(0);
      await expect(footer).toHaveCount(0);
      await expect(page.getByRole("heading", { name: "Round 1 Pairings", exact: true })).toBeVisible();
      await expect.poll(() => savedState().status).toBe("in_progress");
      expect(savedState().currentRound).toBe(1);
      const games = savedState().rounds[0].games;
      expect(games).toHaveLength(2);
      expect(games.flatMap(game => [game.whiteId, game.blackId]).sort()).toEqual(players.map(player => player.id).sort());
      await page.getByRole("button", { name: /^Players(?: \d+)?$/ }).filter({ visible: true }).click();
      await expect(page.locator("[data-director-registration-start]")).toHaveCount(0);
    });
  });
}

test("Home Start Tournament: empty roster and tab visibility guards", async ({ browser }) => {
  const scenario: Scenario = { name: "home-start-empty", width: 390, theme: "light", home: true, empty: true };
  await withFixture(browser, scenario, async ({ page }) => {
    const footer = page.locator("[data-director-registration-start]");
    await expect(footer.getByRole("button", { name: "Start Tournament", exact: true })).toBeDisabled();
    await expect(footer.getByText("Waiting for players", { exact: true })).toBeVisible();
    await expect(footer.getByText("Swiss requires at least 2 players.", { exact: true })).toBeVisible();
    for (const tab of ["Standings", "Settings"]) {
      await page.getByRole("button", { name: tab, exact: true }).filter({ visible: true }).click();
      await expect(footer).toHaveCount(0);
    }
    await page.getByRole("button", { name: /^Players(?: \d+)?$/ }).filter({ visible: true }).click();
    await expect(footer).toHaveCount(1);
    await expect(footer.getByRole("button", { name: "Start Tournament", exact: true })).toBeDisabled();
    // The primary tab and existing floating shortcut both have the Home label.
    await page.getByRole("button", { name: "Home", exact: true }).filter({ visible: true }).first().click();
    await expect(footer).toHaveCount(1);
    await expect(footer.getByRole("button", { name: "Start Tournament", exact: true })).toBeDisabled();
  });
});
