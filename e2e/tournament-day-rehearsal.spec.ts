/* eslint-disable @typescript-eslint/no-explicit-any -- Private synthetic rehearsal state and captured HTTP payloads. */
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { largeEventSwissFixture, largeEventPlayers } from "../tests/fixtures/large-event-audit";
import { getAdvancingPlayerId } from "../client/src/lib/swiss";

/** REAL Express, SQL, cookie authentication and EventSource. No blanket API fixtures.
 * Only explicitly marked ACK loss / camera / visibility / offline simulations are used. */
const root = path.resolve("docs/qa/tournament-day-rehearsal");
fs.mkdirSync(root, { recursive: true });
const run = process.env.REHEARSAL_RUN ?? `td-${Date.now().toString(36)}`;
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" }).filter({ visible: true }).first();
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
type Session = { context: BrowserContext; page: Page; errors: string[]; network: any[] };
async function session(browser: Browser, width = 1440, installEligible = false): Promise<Session> {
  const context = await browser.newContext({ baseURL: "http://127.0.0.1:3000", viewport: { width, height: width > 900 ? 1000 : 844 }, hasTouch: true, reducedMotion: "reduce", serviceWorkers: "block",
    ...(installEligible ? { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1" } : {}) });
  await context.addInitScript(() => { localStorage.setItem("theme", "light"); });
  const page = await context.newPage(); const errors: string[] = [], network: any[] = [];
  page.setDefaultTimeout(15000);
  page.on("pageerror", error => { if (!(error.message === "WebSocket closed without opened." && error.stack?.includes("/@vite/client:"))) errors.push(error.stack ?? error.message); });
  page.on("response", response => { if (response.url().includes("/api/tournament/")) network.push({ url: new URL(response.url()).pathname, method: response.request().method(), status: response.status(), at: performance.now() }); });
  return { context, page, errors, network };
}
async function json(context: BrowserContext, method: string, url: string, data?: any) {
  const response = await context.request.fetch(url, { method, ...(data === undefined ? {} : { data }) });
  const body = await response.json();
  expect(response.ok(), `${method} ${url}: ${JSON.stringify(body)}`).toBeTruthy(); return body;
}
async function snapshot(host: Session, id: string) { return json(host.context, "GET", `/api/tournament/${id}/state`); }
async function saved(host: Session, id: string, predicate: (state: any) => boolean) {
  let result: any; await expect.poll(async () => { result = await snapshot(host, id); return predicate(result.state); }, { timeout: 25000, intervals: [200, 400, 800] }).toBe(true); return result;
}
async function tap(page: Page, name: string | RegExp) {
  const target = button(page, name); await target.scrollIntoViewIfNeeded();
  const geometry = await target.evaluate(element => { const r = element.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, height: r.height, unoccluded: element.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) }; });
  expect(geometry.unoccluded).toBe(true); expect(geometry.height).toBeGreaterThanOrEqual(44);
  await page.touchscreen.tap(geometry.x, geometry.y); return geometry;
}
async function capture(page: Page, name: string) { await page.screenshot({ path: path.join(root, `${name}.png`), fullPage: false }); }
function evidence(name: string, value: any) { fs.writeFileSync(path.join(root, `${name}.json`), JSON.stringify({ run, transport: "real Express + SQL + SSE", ...value }, null, 2) + "\n"); }
async function guest(host: Session) {
  await host.page.goto("/"); await json(host.context, "POST", "/api/auth/guest", { displayName: "Private rehearsal director" }); await host.page.reload();
}
function config(id: string, format = "swiss_elim", maxPlayers = 100) { return { id, name: `Private rehearsal ${id}`, inviteCode: `R-${id.slice(-9)}_A`, directorCode: "REHEARSAL-ONLY", venue: "Private synthetic rehearsal", date: "2026-12-07", description: "Private integration rehearsal; synthetic players, no real attendees", format, entryMode: format === "swiss_elim" ? "large_event" : "quickstart", rounds: 5, ...(format === "swiss_elim" ? { swissRounds: 5, swissPhaseRounds: 5, elimCutoff: 8 } : {}), maxPlayers, timeBase: 10, timeIncrement: 5, timePreset: "10+5", ratingSystem: "chess.com", ratingType: "rapid", createdAt: new Date().toISOString() }; }
async function create(host: Session, cfg: any) {
  const result = await json(host.context, "POST", "/api/auth/user/tournaments", { tournamentId: cfg.id, name: cfg.name, inviteCode: cfg.inviteCode, config: cfg });
  await host.page.evaluate(({ cfg }) => {
    const registry = JSON.parse(localStorage.getItem("otb-tournament-registry-v1") ?? "[]");
    localStorage.setItem("otb-tournament-registry-v1", JSON.stringify([...registry.filter((item: any) => item.id !== cfg.id), cfg]));
    const sessions = JSON.parse(localStorage.getItem("otb-director-sessions-v1") ?? "[]");
    localStorage.setItem("otb-director-sessions-v1", JSON.stringify([...sessions.filter((item: any) => item.tournamentId !== cfg.id), { tournamentId: cfg.id, grantedAt: new Date().toISOString() }]));
  }, { cfg: result.config });
  return result;
}
async function seed(host: Session, id: string, state: any) {
  // Historical setup is explicitly seeded, not a live director action. Unmount
  // first so its old fixture's autosave/cache cannot race the new saved history.
  await host.page.goto("/");
  const before = await snapshot(host, id);
  const result = await json(host.context, "PUT", `/api/tournament/${id}/state`, { baseRevision: before.revision, state: { ...before.state, ...state, tournamentId: id, tournamentName: before.state.tournamentName, config: before.state.config } });
  await host.page.evaluate(id => localStorage.removeItem(`otb-director-state-v3-${id}`), id);
  return result;
}
async function hostOpen(host: Session, id: string) {
  await host.page.goto(`/tournament/${id}/manage`); await expect(button(host.page, /^Home$/)).toBeVisible();
  const server = await snapshot(host, id);
  await expect.poll(() => host.page.evaluate(id => {
    const state = JSON.parse(localStorage.getItem(`otb-director-state-v3-${id}`) ?? "null")?.state;
    return state && { players: state.players.length, currentRound: state.currentRound, rounds: state.rounds };
  }, id), { timeout: 20000 }).toEqual({ players: server.state.players.length, currentRound: server.state.currentRound, rounds: server.state.rounds });
}
async function home(page: Page) { await button(page, /^Home$/).click(); }
const gamesOf = (state: any) => state.rounds.find((round: any) => round.number === state.currentRound)?.games ?? [];
const playerOf = (state: any, id: string) => state.players.find((player: any) => player.id === id);
async function boardResult(host: Session, id: string, game: any, result: string) {
  await home(host.page); const before = await snapshot(host, id);
  const card = host.page.locator(`[id="board-card-${game.id}"]`); await expect(card).toBeVisible();
  const target = result === "½-½" ? card.getByRole("button", { name: /^Draw/ }) : card.locator(`button[title="${playerOf(before.state, result === "1-0" ? game.whiteId : game.blackId).name} wins"]`);
  const ack = host.page.waitForResponse(response => response.url().endsWith(`/api/tournament/${id}/state`) && response.request().method() === "PUT" && response.ok() && gamesOf(response.request().postDataJSON().state).some((candidate: any) => candidate.id === game.id && candidate.result === result), { timeout: 25000 });
  const start = performance.now(); await target.click();
  if (await card.getByRole("button", { name: "Confirm", exact: true }).isVisible().catch(() => false)) await card.getByRole("button", { name: "Confirm", exact: true }).click();
  const response = await ack; const body = await response.json(); const elapsedMs = performance.now() - start;
  const authoritative = await saved(host, id, state => gamesOf(state).find((candidate: any) => candidate.id === game.id)?.result === result);
  return { elapsedMs, revision: body.revision, authoritativeRevision: authoritative.revision, state: authoritative.state };
}
async function nextRound(host: Session, id: string) {
  const before = await snapshot(host, id); const next = before.state.currentRound + 1;
  await button(host.page, `Generate Round ${next}`).click(); return saved(host, id, state => state.currentRound === next);
}
async function manualJoin(user: Session, code: string, name: string, rating = 1650, dropAck = false) {
  const page = user.page; await page.goto(`/join/${code}`);
  await page.getByLabel("Player Name", { exact: true }).fill(name);
  await button(page, /I don’t have a/).click(); await page.getByLabel("Your ELO rating", { exact: true }).fill(String(rating));
  const narrow = page.viewportSize()?.width === 390;
  if (narrow) { await page.getByLabel("Your ELO rating", { exact: true }).focus(); await page.setViewportSize({ width: 390, height: 500 }); }
  await tap(page, "Continue"); await expect(page.getByRole("heading", { name: "Review your registration" })).toBeVisible();
  if (narrow) await page.setViewportSize({ width: 390, height: 844 });
  let lost: any;
  if (dropAck) await user.context.route("**/api/tournament/*/players", async route => {
    if (route.request().method() !== "POST" || lost) return route.continue();
    const response = await route.fetch(); lost = { status: response.status(), body: await response.json(), request: route.request().postDataJSON() }; await route.abort("failed");
  });
  await tap(page, "Confirm registration");
  if (dropAck) { await expect(button(page, "Retry registration")).toBeVisible(); await tap(page, "Retry registration"); }
  await expect(page.getByRole("region", { name: "Registration confirmation" })).toBeVisible({ timeout: 25000 });
  const receipts = await page.evaluate(() => JSON.parse(localStorage.getItem("otb_registrations") ?? "[]"));
  expect(await page.evaluate(() => localStorage.getItem("otb-director-sessions-v1"))).toBeNull();
  return { receipt: receipts.at(-1), lost };
}
async function openPlayer(user: Session, id: string, player: any) {
  await user.page.goto(`/tournament/${id}/play?username=${encodeURIComponent(player.username)}&name=${encodeURIComponent(player.name)}`);
}
async function assertBoard(user: Session, state: any, player: any) {
  const game = gamesOf(state).find((game: any) => game.whiteId === player.id || game.blackId === player.id);
  expect(game, `assignment for ${player.id}`).toBeTruthy();
  const white = game.whiteId === player.id, opponent = playerOf(state, white ? game.blackId : game.whiteId);
  await expect(user.page.getByText(`Playing as ${white ? "White" : "Black"}`, { exact: true })).toBeVisible({ timeout: 25000 });
  await expect(user.page.getByText(opponent.name, { exact: true }).filter({ visible: true }).first()).toBeVisible();
  await expect(user.page.locator("body")).toContainText(`Board ${game.board}`);
  return { playerId: player.id, opponentId: opponent.id, color: white ? "white" : "black", board: game.board, round: state.currentRound };
}

test.describe("Tournament-day normal persistence rehearsal", () => {
  test.setTimeout(300000);
  test("1 door to correct board through real saved state", async ({ browser }) => {
    const host = await session(browser); const participants: Session[] = []; const checks: any = {};
    let id = "";
    try {
      await host.page.goto("/?action=create");
      await button(host.page, /Large Event/).click();
      await expect(host.page.getByLabel("Tournament name", { exact: true })).toBeVisible();
      await button(host.page, "Back to options").click();
      await button(host.page, "Quickstart. Quick setup").click();
      await host.page.getByLabel("Tournament name", { exact: true }).fill(`Private door rehearsal ${run}`);
      for (const name of ["Date & venue", "Competition", "Clock", "Ratings", "Review & create"]) {
        await tap(host.page, "Continue");
        await expect(host.page.getByRole("heading", { name, exact: true })).toBeVisible();
      }
      await expect(host.page.getByRole("region", { name: "Review & create", exact: true })).toContainText("Swiss · 5 rounds");
      await expect(host.page.getByRole("region", { name: "Review & create", exact: true })).toContainText("16 players");
      await expect(host.page.getByText("10+5", { exact: true }).first()).toBeVisible();
      const createResponse = host.page.waitForResponse(response => response.url().endsWith("/api/auth/user/tournaments") && response.request().method() === "POST", { timeout: 30000 });
      await tap(host.page, "Create tournament"); const created = await (await createResponse).json(); id = created.config.id;
      expect(created.config).toMatchObject({ format: "swiss", rounds: 5, maxPlayers: 16, timeBase: 10, timeIncrement: 5 });
      expect(created.config.swissRounds).toBeUndefined(); checks.creation = created.config;
      await expect(host.page.getByRole("region", { name: "Tournament invite" })).toBeVisible();
      // Use the existing authenticated custom-invite endpoint: same saved event, punctuation-preserving slug.
      const code = `TD-${run.slice(-8)}_A`; await json(host.context, "PATCH", `/api/auth/user/tournaments/${id}/custom-slug`, { customSlug: code });
      checks.savedInvite = { code, canonicalCode: created.inviteCode, type: "saved custom invite slug" };
      await tap(host.page, "Go to Tournament"); await hostOpen(host, id);
      checks.parity = [];
      for (const method of ["typed", "paste-code", "paste-url", "direct", "qr-payload"]) {
        const user = await session(browser, 487, true); participants.push(user); const page = user.page;
        if (method === "direct" || method === "qr-payload") await page.goto(`/join/${code}`);
        else {
          await page.goto("/join"); const field = page.getByLabel("Tournament Code", { exact: true });
          if (method === "typed") await field.pressSequentially(code);
          else await field.evaluate((element, text) => { const data = new DataTransfer(); data.setData("text/plain", text); element.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true })); }, method === "paste-code" ? `  ${code}  ` : `http://127.0.0.1:3000/join/${code}?source=rehearsal`);
          await tap(page, "Continue");
        }
        await expect(page.getByRole("heading", { name: created.config.name, exact: true })).toBeVisible();
        await expect(button(page, /I don’t have a/)).toBeVisible(); await expect(button(page, "Chess.com profile")).toBeVisible();
        const resolved = await json(user.context, "GET", `/api/auth/join/resolve/${code}`);
        expect(resolved.tournamentId).toBe(id); checks.parity.push({ method, id: resolved.tournamentId, policy: resolved.registrationPolicy });
        await user.context.close(); participants.pop();
      }
      const rated = await session(browser, 487, true); participants.push(rated);
      await rated.page.goto(`/join/${code}`); await rated.page.getByLabel("Player Name", { exact: true }).fill("Rehearsal rated player");
      await rated.page.getByLabel("Chess.com username", { exact: true }).fill("humblelowkey");
      checks.continue487 = await tap(rated.page, "Continue");
      await expect(rated.page.getByRole("heading", { name: "Review your registration" })).toBeVisible({ timeout: 45000 });
      await tap(rated.page, "Confirm registration"); await expect(rated.page.getByRole("region", { name: "Registration confirmation" })).toBeVisible();
      const ratedReceipt = await rated.page.evaluate(() => JSON.parse(localStorage.getItem("otb_registrations") ?? "[]").at(-1));
      const manual = await session(browser, 390, true); participants.push(manual);
      const manualResult = await manualJoin(manual, code, "Rehearsal manual player", 1650, true); checks.lostAcknowledgment = manualResult;
      const roster = await json(host.context, "GET", `/api/tournament/${id}/players`);
      expect(roster.players).toHaveLength(2); expect(new Set(roster.players.map((player: any) => player.id)).size).toBe(2);
      checks.roster = roster.players;
      await manual.page.reload(); await expect(manual.page.getByRole("region", { name: "Registration confirmation" })).toBeVisible();
      await tap(manual.page, "Waiting for pairings"); await tap(rated.page, "Waiting for pairings");
      await host.page.reload(); await button(host.page, /^Players/).click(); await button(host.page, /^Start Tournament/).click();
      await host.page.getByRole("dialog", { name: "Start tournament confirmation" }).getByRole("button", { name: "Start Tournament", exact: true }).click();
      const live = await saved(host, id, state => state.currentRound === 1 && gamesOf(state).length === 1);
      checks.assignments = [];
      for (const user of [rated, manual]) {
        const receipt = user === rated ? ratedReceipt : manualResult.receipt; const player = live.state.players.find((player: any) => player.username === receipt.username);
        checks.assignments.push(await assertBoard(user, live.state, player));
      }
      await capture(manual.page, "01-manual-player-correct-board-390"); await capture(host.page, "01-director-round-one");
      checks.authoritative = live; expect(host.errors).toEqual([]); for (const user of participants) expect(user.errors).toEqual([]);
      evidence("scenario-1", checks);
    } finally {
      evidence("scenario-1-last-state", { id, checks, hostErrors: host.errors, network: host.network, ...(id ? { saved: await snapshot(host, id).catch(() => null) } : {}) });
      await host.context.close(); for (const user of participants) await user.context.close();
    }
  });
});

test.describe("Reproduced high-risk identity boundary", () => {
  test.setTimeout(90000);
  test("same-handle providers honor the canonical participant ID", async ({ browser }) => {
    const host = await session(browser), user = await session(browser, 390); const id = `${run}-identity`;
    try {
      await guest(host); await create(host, config(id, "swiss", 16));
      const players = largeEventPlayers(4).map((player, index) => ({ ...player, name: ["Chess.com same handle", "Opponent one", "Lichess same handle", "Opponent two"][index], username: index === 0 || index === 2 ? "samehandle" : player.username, platform: index === 2 ? "lichess" : "chesscom" }));
      const games = [{ id: `${id}-b1`, board: 1, whiteId: players[0].id, blackId: players[1].id, result: "*" }, { id: `${id}-b2`, board: 2, whiteId: players[3].id, blackId: players[2].id, result: "*" }];
      await seed(host, id, { players, currentRound: 1, rounds: [{ number: 1, status: "in_progress", games }], status: "in_progress" });
      await user.page.goto(`/tournament/${id}/play?username=samehandle&playerId=${players[2].id}&platform=lichess`);
      await expect(user.page.getByText(/Playing as (White|Black)/).first()).toBeVisible();
      const observed = await user.page.getByText(/Playing as (White|Black)/).first().innerText();
      evidence("identity-boundary", { id, expected: { playerId: players[2].id, board: 2, color: "Black", opponentId: players[3].id }, observed, live: await snapshot(host, id) });
      await capture(user.page, "identity-boundary");
      await expect(user.page.getByText("Playing as Black", { exact: true })).toBeVisible();
      await expect(user.page.getByText("Opponent two", { exact: true }).filter({ visible: true }).first()).toBeVisible();
      await expect(user.page.locator("body")).toContainText("Board 2");
    } finally { await host.context.close(); await user.context.close(); }
  });
});

function tiedSwiss(rounds = 5) {
  const state = largeEventSwissFixture(16, rounds);
  state.players = state.players.map(player => ({ ...player, elo: 1200, pairingRating: 1200, points: rounds / 2, wins: 0, losses: 0, draws: rounds, buchholz: rounds * rounds / 2 }));
  state.rounds = state.rounds.map(round => ({ ...round, games: round.games.map(game => ({ ...game, result: "½-½" as const })) }));
  return state;
}
function remap(state: any, mapping: Record<string, any>) {
  return { ...state, players: state.players.map((player: any) => ({ ...player, ...(mapping[player.id] ?? {}) })), rounds: state.rounds.map((round: any) => ({ ...round, games: round.games.map((game: any) => ({ ...game, whiteId: mapping[game.whiteId]?.id ?? game.whiteId, blackId: mapping[game.blackId]?.id ?? game.blackId })) })) };
}
async function background(user: Session, hidden: boolean) {
  await user.page.evaluate(hidden => { Object.defineProperty(document, "visibilityState", { configurable: true, value: hidden ? "hidden" : "visible" }); Object.defineProperty(document, "hidden", { configurable: true, value: hidden }); document.dispatchEvent(new Event("visibilitychange")); }, hidden);
}
async function resolve(host: Session, id: string, game: any, winner: string, reason = "Private rehearsal playoff won") {
  const region = host.page.getByRole("region", { name: `Tiebreak for Board ${game.board}`, exact: true }).filter({ visible: true }).first();
  await region.getByLabel("Advancing player", { exact: true }).selectOption(winner);
  await region.getByLabel("Playoff or ruling reason", { exact: true }).fill(reason);
  await region.getByRole("button", { name: "Record advancing player" }).click();
  return saved(host, id, state => gamesOf(state).find((candidate: any) => candidate.id === game.id)?.advancingPlayerId === winner);
}

test.describe("Swiss cut normal persistence", () => {
  test.setTimeout(240000);
  test("2 registered players cross the tied cut and recover published assignments", async ({ browser }) => {
    const host = await session(browser), qualifier = await session(browser, 390), outside = await session(browser, 390);
    const id = `${run}-cut`; const checks: any = {};
    try {
      await guest(host); const created = await create(host, config(id));
      const a = await manualJoin(qualifier, created.inviteCode, "Test Player 10", 1200);
      const b = await manualJoin(outside, created.inviteCode, "Test Player 8", 1200);
      const registrations = (await json(host.context, "GET", `/api/tournament/${id}/players`)).players;
      const p10 = registrations.find((player: any) => player.id === a.receipt.playerId), p8 = registrations.find((player: any) => player.id === b.receipt.playerId);
      const mapping = { "qa-p10": p10, "qa-p8": p8 };
      await seed(host, id, remap(tiedSwiss(3), mapping)); await hostOpen(host, id); await host.page.reload();
      const round3 = await snapshot(host, id); expect(round3.state).toMatchObject({ swissRounds: 5, currentRound: 3, elimPhase: "swiss" }); checks.round3 = round3;
      await openPlayer(qualifier, id, p10); await openPlayer(outside, id, p8); await qualifier.page.reload();
      const setup = remap(tiedSwiss(5), mapping); setup.rounds[4].status = "in_progress"; setup.rounds[4].games = setup.rounds[4].games.map((game: any) => ({ ...game, result: "*" }));
      setup.players = setup.players.map((player: any) => ({ ...player, points: 2, draws: 4, buchholz: 8 }));
      await seed(host, id, setup); await hostOpen(host, id);
      for (const game of gamesOf(setup)) await boardResult(host, id, game, "½-½");
      await button(host.page, /^Players/).click();
      await button(host.page, "Withdraw Test Player 1 from future pairings").click(); await button(host.page, "Withdraw player").click();
      const withdrawn = await saved(host, id, state => state.players.find((player: any) => player.id === "qa-p1")?.withdrawn === true);
      await home(host.page); await button(host.page, "Review & Publish Bracket").click();
      const dialog = host.page.getByRole("dialog", { name: "Review qualification" });
      await expect(dialog.getByRole("region", { name: "Director qualification resolution" })).toBeVisible();
      await dialog.getByRole("button", { name: "Move Test Player 8 down within tie", exact: true }).click();
      await dialog.getByRole("button", { name: "Move Test Player 8 down within tie", exact: true }).click();
      const reason = "Rehearsal playoff: Player 10 qualifies; Player 8 finishes ninth";
      await dialog.getByLabel("Playoff or ruling reason (required)").fill(reason);
      const reviewed = await dialog.locator("tbody tr[data-seed]").evaluateAll(rows => rows.map(row => ({ id: row.getAttribute("data-player-id"), seed: Number(row.getAttribute("data-seed")) })));
      expect(reviewed).toHaveLength(8); expect(reviewed[7].id).toBe(p10.id); expect(reviewed.map(row => row.id)).not.toContain(p8.id); expect(reviewed.map(row => row.id)).not.toContain("qa-p1");
      checks.reviewed = reviewed; checks.ruling = reason; checks.withdrawn = withdrawn;
      await capture(host.page, "02-tied-cut-reviewed-exact-ids");
      await background(qualifier, true); await qualifier.context.setOffline(true);
      await dialog.getByRole("button", { name: "Publish bracket", exact: true }).click();
      const published = await saved(host, id, state => state.elimPhase === "elimination");
      expect(published.state.bracketPublication.playerIds).toEqual(reviewed.map(row => row.id)); expect(published.state.bracketPublication.resolutionReason).toBe(reason);
      checks.publication = published;
      await qualifier.context.setOffline(false); await background(qualifier, false);
      checks.assignment = await assertBoard(qualifier, published.state, p10);
      await expect(qualifier.page.locator("body")).toContainText("Swiss finish #8");
      await expect(qualifier.page.locator("body")).toContainText(reason);
      await expect(outside.page.getByRole("heading", { name: "Swiss qualification complete" })).toBeVisible({ timeout: 20000 });
      checks.outsideText = await outside.page.locator("body").innerText(); await capture(outside.page, "02-outside-cut-status");
      evidence("scenario-2", checks);
      await expect(outside.page.locator("body")).toContainText("Swiss finish #9");
      await expect(outside.page.locator("body")).toContainText(reason);
      await outside.page.getByRole("link", { name: "View bracket", exact: true }).click();
      await expect(outside.page).toHaveURL(new RegExp(`/tournament/${id}$`));
      expect(await qualifier.page.evaluate(() => localStorage.getItem("otb-director-sessions-v1"))).toBeNull();
      expect(await outside.page.evaluate(() => localStorage.getItem("otb-director-sessions-v1"))).toBeNull();
      evidence("scenario-2", { ...checks, bracketLinkWorks: true, noRegistrationRedirect: true });
    } finally {
      evidence("scenario-2-last-state", { id, checks, saved: await snapshot(host, id).catch(() => null), hostErrors: host.errors });
      await host.context.close(); await qualifier.context.close(); await outside.context.close();
    }
  });
});

async function publish(host: Session, id: string) {
  await home(host.page); await button(host.page, "Review & Publish Bracket").click();
  const dialog = host.page.getByRole("dialog", { name: "Review qualification" });
  const reviewed = await dialog.locator("tbody tr[data-seed]").evaluateAll(rows => rows.map(row => row.getAttribute("data-player-id")));
  await dialog.getByRole("button", { name: "Publish bracket", exact: true }).click();
  const result = await saved(host, id, state => state.elimPhase === "elimination"); expect(result.state.bracketPublication.playerIds).toEqual(reviewed); return result;
}
const favoriteResult = (seeds: string[], game: any) => seeds.indexOf(game.whiteId) < seeds.indexOf(game.blackId) ? "1-0" : "0-1";
async function firstTableIds(page: Page, caption: string, players: any[]) {
  const table = page.getByRole("table", { name: caption, exact: true }); await expect(table).toBeVisible();
  return table.locator("tbody tr").evaluateAll((rows, players) => rows.slice(0, 3).map(row => { const names = Array.from(row.querySelectorAll('th[scope="row"] span')).map(span => span.textContent?.trim()); return players.find(player => names.includes(player.name))?.id ?? null; }), players.map(({ id, name }) => ({ id, name })));
}

test.describe("Official bracket normal persistence", () => {
  test.setTimeout(300000);
  test("3 favorites topology then draw resolution upset champion and one official announcement", async ({ browser }) => {
    const host = await session(browser), white = await session(browser, 390), black = await session(browser, 390); const checks: any = {};
    const favoritesId = `${run}-favorites`, id = `${run}-final`, clubId = `${run}-club`;
    try {
      await guest(host); await create(host, config(favoritesId)); await seed(host, favoritesId, largeEventSwissFixture(16, 5)); await hostOpen(host, favoritesId);
      let event = await publish(host, favoritesId); const seeds = event.state.bracketPublication.playerIds;
      for (const game of gamesOf(event.state)) await boardResult(host, favoritesId, game, favoriteResult(seeds, game));
      event = await nextRound(host, favoritesId);
      checks.favoritesSemifinals = gamesOf(event.state).map((game: any) => [seeds.indexOf(game.whiteId) + 1, seeds.indexOf(game.blackId) + 1].sort((a, b) => a - b));
      expect(checks.favoritesSemifinals).toEqual([[1, 4], [2, 3]]);
      // A separate synthetic full account is needed only for this private test club.
      const registration = await json(host.context, "POST", "/api/auth/register", { email: `${run}-rehearsal@example.invalid`, password: randomUUID(), displayName: "Private test director" });
      checks.accountId = registration.user.id; await host.page.reload();
      await json(host.context, "POST", "/api/clubs", { id: clubId, name: `Private rehearsal ${run}`, slug: clubId, joinPolicy: "private", description: "Private synthetic tournament integration rehearsal" });
      const cfg = { ...config(id), clubId, clubName: `Private rehearsal ${run}` }; await create(host, cfg);
      await json(host.context, "POST", `/api/clubs/${clubId}/events`, { id: `${id}-event`, title: cfg.name, startAt: "2026-12-07T12:00:00Z", eventType: "tournament", tournamentId: id });
      await seed(host, id, largeEventSwissFixture(16, 5)); await hostOpen(host, id); event = await publish(host, id);
      const cut = event.state.bracketPublication.playerIds, quarters = clone(gamesOf(event.state)), drawn = quarters[0];
      await openPlayer(white, id, playerOf(event.state, drawn.whiteId)); await openPlayer(black, id, playerOf(event.state, drawn.blackId));
      // Capture the real SSE announcement independently; no provider delivery is faked.
      await white.page.evaluate(id => {
        (window as any).__rehearsalAnnouncements = [];
        const source = new EventSource(`/api/tournament/${id}/players/stream`);
        source.addEventListener("tournament_ended", (event: MessageEvent) => (window as any).__rehearsalAnnouncements.push(JSON.parse(event.data)));
        (window as any).__rehearsalAnnouncementSource = source;
      }, id);
      await boardResult(host, id, drawn, "½-½");
      for (const game of quarters.slice(1)) await boardResult(host, id, game, favoriteResult(cut, game));
      const beforeRefresh = await snapshot(host, id);
      await host.page.reload(); await white.page.reload(); await black.page.reload();
      await expect(white.page.getByRole("heading", { name: "Tiebreak required" })).toBeVisible(); await expect(black.page.getByRole("heading", { name: "Tiebreak required" })).toBeVisible();
      await expect(white.page.locator("body")).toContainText(playerOf(event.state, drawn.blackId).name); await expect(black.page.locator("body")).toContainText(playerOf(event.state, drawn.whiteId).name);
      checks.pendingDraw = await snapshot(host, id); await capture(white.page, "03-pending-quarterfinal-white"); await capture(black.page, "03-pending-quarterfinal-black");
      const winner = cut.indexOf(drawn.whiteId) < cut.indexOf(drawn.blackId) ? drawn.whiteId : drawn.blackId;
      event = await resolve(host, id, drawn, winner);
      // Repeat the exact saved ruling request as a lost-ACK replay; one advancing ID/history remains.
      const rulingState = clone(event.state); const retry = await json(host.context, "PUT", `/api/tournament/${id}/state`, { state: rulingState, baseRevision: event.revision - 1 });
      expect(retry.alreadyPublished).toBe(true); const history = gamesOf((await snapshot(host, id)).state).find((game: any) => game.id === drawn.id);
      expect(history.result).toBe("½-½"); expect(getAdvancingPlayerId(history)).toBe(winner); checks.ruling = history;
      const afterRefreshRuling = await snapshot(host, id);
      expect(gamesOf(afterRefreshRuling.state).map((game: any) => game.result)).toEqual(gamesOf(beforeRefresh.state).map((game: any) => game.result));
      expect(afterRefreshRuling.state.resultHistory.filter((entry: any) => entry.gameId === drawn.id && entry.advancingPlayerId)).toHaveLength(1);
      checks.confirmedResultsSurviveRefresh = true;
      event = await nextRound(host, id); expect(gamesOf(event.state).map((game: any) => [cut.indexOf(game.whiteId) + 1, cut.indexOf(game.blackId) + 1].sort((a, b) => a - b))).toEqual([[1, 4], [2, 3]]);
      for (const game of gamesOf(event.state)) await boardResult(host, id, game, favoriteResult(cut, game));
      event = await nextRound(host, id); const final = gamesOf(event.state).find((game: any) => !game.isThirdPlace), bronze = gamesOf(event.state).find((game: any) => game.isThirdPlace);
      expect(bronze).toBeTruthy(); await boardResult(host, id, final, "½-½"); await boardResult(host, id, bronze, "½-½");
      const upset = cut.indexOf(final.whiteId) > cut.indexOf(final.blackId) ? final.whiteId : final.blackId;
      event = await resolve(host, id, final, upset); expect(event.state.status).not.toBe("completed");
      await openPlayer(white, id, playerOf(event.state, upset));
      await white.page.evaluate(id => {
        (window as any).__rehearsalAnnouncements = [];
        const source = new EventSource(`/api/tournament/${id}/players/stream`);
        source.addEventListener("tournament_ended", (event: MessageEvent) => (window as any).__rehearsalAnnouncements.push(JSON.parse(event.data)));
        (window as any).__rehearsalAnnouncementSource = source;
      }, id);
      let dropped: any;
      await host.context.route(`**/api/tournament/${id}/end`, async route => {
        if (dropped) return route.continue(); const response = await route.fetch(); dropped = { status: response.status(), body: await response.json(), request: route.request().postDataJSON() }; await route.abort("failed");
      });
      await resolve(host, id, bronze, bronze.whiteId);
      await expect(button(host.page, "Retry finalization")).toBeVisible({ timeout: 25000 }); await button(host.page, "Retry finalization").click();
      const completed = await saved(host, id, state => state.status === "completed"); checks.completed = completed;
      const official = completed.state.officialResults.placements; expect(official[0].playerId).toBe(upset); checks.officialIds = official.map((row: any) => row.playerId);
      const cumulative = [...completed.state.players].sort((a: any, b: any) => b.points - a.points)[0]; expect(cumulative.id).not.toBe(upset); checks.cumulativeLeader = cumulative.id;
      await expect(host.page.getByTestId("tournament-completion-banner")).toBeVisible();
      await expect(white.page.locator("body")).toContainText("You finished #1", { timeout: 25000 });
      const announcements = await white.page.evaluate(() => (window as any).__rehearsalAnnouncements); expect(announcements).toHaveLength(1); expect(announcements[0].officialResults.placements).toEqual(official); checks.announcements = announcements;
      const retryEnd = await json(host.context, "POST", `/api/tournament/${id}/end`, dropped.request); expect(retryEnd.alreadyCompleted).toBe(true); expect(retryEnd.revision).toBe(completed.revision);
      const feed = await json(host.context, "GET", `/api/clubs/${clubId}/feed`); const cards = feed.filter((row: any) => row.type === "tournament_completed" && JSON.parse(row.payload).tournamentId === id);
      expect(cards).toHaveLength(1); const payload = JSON.parse(cards[0].payload); expect(payload.tournamentPodium.map((row: any) => row.playerId)).toEqual(official.slice(0, 3).map((row: any) => row.playerId)); checks.clubCard = cards[0];
      await black.page.goto(`/tournament/${id}/results`); await expect(black.page.getByText("Champion", { exact: true })).toBeVisible();
      const rows = await black.page.locator("table tbody tr").allTextContents(); for (let index = 0; index < 3; index++) expect(rows[index]).toContain(playerOf(completed.state, official[index].playerId).name);
      await capture(black.page, "03-official-upset-champion-public-results");
      await host.page.goto(`/tournament/${id}/report`); await host.page.getByRole("tab", { name: "Cross-Table", exact: true }).click();
      expect(await firstTableIds(host.page, "Player cross-table results", completed.state.players)).toEqual(official.slice(0, 3).map((row: any) => row.playerId));
      await host.page.goto(`/clubs/${clubId}/home`); await button(host.page, "Feed").click();
      for (const placement of official.slice(0, 3)) await expect(host.page.locator("body")).toContainText(playerOf(completed.state, placement.playerId).name);
      await capture(host.page, "03-private-club-official-podium");
      expect(await white.page.evaluate(() => (window as any).__rehearsalAnnouncements)).toHaveLength(1);
      evidence("scenario-3", { ...checks, droppedCompletionStatus: dropped.status, finalizationReplay: retryEnd.alreadyCompleted, pushProviderDelivery: "Unverified: no push subscriptions or real recipients; actual SSE announcement captured once" });
    } finally {
      evidence("scenario-3-last-state", { id, favoritesId, clubId, checks, saved: await snapshot(host, id).catch(() => null), errors: [...host.errors, ...white.errors, ...black.errors] });
      await host.context.close(); await white.context.close(); await black.context.close();
    }
  });
});

test.describe("100-player real persistence timings", () => {
  test.setTimeout(360000);
  test("4 saved ACK and correct board delivery across foreground background and interruption", async ({ browser }) => {
    const host = await session(browser), user = await session(browser, 390); const resultSamples: any[] = [], publicationSamples: any[] = [];
    try {
      await guest(host);
      for (const condition of ["foreground", "background-resume", "short-offline-reconnect"]) {
        const id = `${run}-timing-${condition}`; const cfg = config(id); cfg.inviteCode = `TM-${condition.slice(0, 3)}_${run.slice(-3)}`;
        await create(host, cfg); const initial = largeEventSwissFixture(100, 0); initial.currentRound = 0; initial.status = "registration";
        await seed(host, id, initial); await hostOpen(host, id); const participant = initial.players[0]; await openPlayer(user, id, participant);
        for (let number = 1; number <= 3; number++) {
          if (number > 1) {
            const completed = largeEventSwissFixture(100, number - 1); await seed(host, id, completed); await hostOpen(host, id);
          }
          if (condition !== "foreground") await background(user, true);
          if (condition === "short-offline-reconnect") { await user.context.setOffline(true); await pause(1200); }
          let target;
          if (number === 1) { await button(host.page, /^Players/).click(); await button(host.page, /^Start Tournament/).click(); target = host.page.getByRole("dialog", { name: "Start tournament confirmation" }).getByRole("button", { name: "Start Tournament", exact: true }); }
          else target = button(host.page, `Generate Round ${number}`);
          const start = performance.now(); await target.click();
          const authoritative = await saved(host, id, state => state.currentRound === number && state.status === "in_progress");
          const committedMs = performance.now() - start;
          if (condition === "short-offline-reconnect") await user.context.setOffline(false);
          if (condition !== "foreground") await background(user, false);
          await expect(user.page.locator("body")).toContainText(`R${number}/5`, { timeout: 25000 });
          const assignment = await assertBoard(user, authoritative.state, participant);
          publicationSamples.push({ condition, sample: number, elapsedMs: performance.now() - start, serverCommitVerifiedMs: committedMs, revision: authoritative.revision, assignment, includesAuthoritativeReadVerification: true });
          const game = gamesOf(authoritative.state)[0]; const pWhite = playerOf(authoritative.state, game.whiteId), pBlack = playerOf(authoritative.state, game.blackId);
          if (condition !== "foreground") { await background(host, true); await pause(250); await background(host, false); }
          if (condition === "short-offline-reconnect") { await host.context.setOffline(true); await pause(1200); await host.context.setOffline(false); }
          const result = await boardResult(host, id, game, pWhite.elo > pBlack.elo ? "1-0" : "0-1");
          resultSamples.push({ condition, sample: number, elapsedMs: result.elapsedMs, revision: result.revision, authoritativeRevision: result.authoritativeRevision });
          evidence("scenario-4", { resultSamples, publicationSamples, device: "Chromium desktop host 1440x1000; touch participant emulation 390x844", network: "Unthrottled sandbox browser-to-local Express; real remote SQL; 1.2s browser offline emulation; visibilityState events simulated, not physical OS suspension", p95: "Not reported: n=3 per condition" });
        }
      }
      await capture(user.page, "04-100-player-live-board-after-reconnect"); expect(host.errors).toEqual([]); expect(user.errors).toEqual([]);
    } finally {
      evidence("scenario-4", { resultSamples, publicationSamples, device: "Chromium desktop host1440x1000; touch participant390x844", network: "Unthrottled sandbox-to-localExpress, real remoteSQL.1.2s offline and visibility simulations, no physicaldevice", errors: [...host.errors, ...user.errors], p95: "Not supported by n=3 per condition" });
      await host.context.close(); await user.context.close();
    }
  });
});

test.describe("Shared registration compatibility smoke", () => {
  test.setTimeout(90000);
  test("existing saved Swiss receipt and Quads registration remain usable", async ({ browser }) => {
    const host = await session(browser), user = await session(browser, 390); const id = `${run}-quads`;
    try {
      const existing = JSON.parse(fs.readFileSync(path.join(root, "existing-swiss-input.json"), "utf8"));
      const existingState = await json(user.context, "GET", `/api/tournament/${existing.tournamentId}/state`);
      const existingPlayer = playerOf(existingState.state, existing.playerId);
      await user.page.goto(`/tournament/${existing.tournamentId}/play?username=${encodeURIComponent(existing.username)}&playerId=${existing.playerId}`);
      const swissAssignment = await assertBoard(user, existingState.state, existingPlayer);
      await user.page.reload(); await assertBoard(user, existingState.state, existingPlayer);
      await guest(host); const cfg = { ...config(id, "quads", 16), entryMode: "quads", rounds: 3, quadRatingSource: "rapid" };
      const created = await create(host, cfg); const registration = await manualJoin(user, created.inviteCode, "Quads rehearsal player");
      await user.page.reload(); await expect(user.page.getByRole("region", { name: "Registration confirmation" })).toBeVisible();
      const state = await snapshot(host, id); expect(state.state.format).toBe("quads"); expect(state.state.totalRounds).toBe(3); expect(state.state.players).toHaveLength(1);
      expect(state.state.players[0].id).toBe(registration.receipt.playerId);
      await tap(user.page, "Waiting for pairings"); await expect(user.page).toHaveURL(new RegExp(`playerId=${registration.receipt.playerId}`));
      expect(await user.page.evaluate(() => localStorage.getItem("otb-director-sessions-v1"))).toBeNull();
      evidence("compatibility-smoke", { id, format: "quads", saved: state, participantUrl: new URL(user.page.url()).pathname + new URL(user.page.url()).search, existingSwiss: { ...existing, assignment: swissAssignment, reloadPassed: true, writes: 0 }, savedSwissCoveredBy: "scenario-1 returning receipt plus read-only earlier-run saved event/reload" });
    } finally { await host.context.close(); await user.context.close(); }
  });
});
