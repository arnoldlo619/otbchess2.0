/* eslint-disable @typescript-eslint/no-explicit-any -- Heterogeneous intercepted API/EventSource fixtures; same exception as repository *.test.ts fixtures. */
import { expect, test, type Browser, type BrowserContext, type Page, type Route } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { largeEventSwissFixture } from "../tests/fixtures/large-event-audit";
import type { DirectorState } from "../client/src/lib/directorState";
import type { Game, Result } from "../client/src/lib/tournamentData";
import { generateSwissPairings, generateEliminationNextRound, generateThirdPlaceGame, getAdvancingPlayerId } from "../client/src/lib/swiss";
import { getQualificationPreview, getLargeEventOfficialResults, publishLargeEventBracket } from "../client/src/lib/largeEvent";
import { isPublicationRetry, preserveTournamentHistory, validateBracketPublication, prepareCompletedTournament, publicationResponse, officialCompletionPayload } from "../server/largeEventPersistence";

/** FIXTURE API MODE ONLY: no production auth, database, SSE transport, or notifications.
 * Every /api request is intercepted; both isolated contexts read one revisioned
 * in-memory authority. The host alone gets a synthetic local UX director session.
 * The EventSource shim delivers captured server-contract events, not shared storage.
 */
const evidenceDir = path.resolve("docs/qa/large-event-audit");
fs.mkdirSync(evidenceDir, { recursive: true });
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
type Capture = { method: string; pathname: string; body: any; at: number; status?: number };

class FixtureApi {
  state: DirectorState;
  revision = 1;
  updatedAt = new Date().toISOString();
  captures: Capture[] = [];
  contexts: BrowserContext[] = [];
  announcements: any[] = [];
  rejected: Capture[] = [];
  delayMs = 15;
  dropNextPublication = false;
  dropNextCompletion = false;
  constructor(state: DirectorState) { this.state = clone(state); }
  snapshot() {
    return { ...clone(this.state), revision: this.revision, updatedAt: this.updatedAt,
      games: clone(this.state.rounds.find(round => round.number === this.state.currentRound)?.games ?? []) };
  }
  async emit(event: string) {
    await Promise.all(this.contexts.flatMap(context => context.pages()).map(page => page.evaluate(({ event }) => {
      (window as any).__qaEmit?.(event, {});
    }, { event }).catch(() => {})));
  }
  commit(next: DirectorState) { this.state = clone(next); this.revision++; this.updatedAt = new Date().toISOString(); }
  async route(route: Route, host: boolean) {
    const request = route.request();
    const pathname = new URL(request.url()).pathname;
    const method = request.method();
    const body = request.postDataJSON();
    const capture = { method, pathname, body, at: performance.now() } as Capture;
    this.captures.push(capture);
    await delay(this.delayMs);
    const json = async (payload: any, status = 200) => {
      capture.status = status;
      await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(payload) });
    };
    const prefix = `/api/tournament/${this.state.tournamentId}`;
    if (pathname === "/api/auth/me") return json({ error: "fixture anonymous" }, 401);
    if (method !== "GET" && !host) { this.rejected.push(capture); return json({ error: "fixture participant is read-only" }, 403); }
    if (pathname === `${prefix}/state` && method === "GET") return json({ state: clone(this.state), revision: this.revision, updatedAt: this.updatedAt });
    if (pathname === `${prefix}/state` && method === "PUT") {
      if (body?.state?.bracketPublication && isPublicationRetry(this.state as any, body.state)) return json({ ok: true, revision: this.revision, ...publicationResponse(this.state as any), alreadyPublished: true });
      if (body?.baseRevision !== this.revision) return json({ error: "revision_conflict", currentRevision: this.revision }, 409);
      try {
        const next = preserveTournamentHistory(this.state as any, body.state) as unknown as DirectorState;
        validateBracketPublication(this.state as any, next as any);
        const published = !this.state.bracketPublication && !!next.bracketPublication;
        this.commit(next);
        if (published && this.dropNextPublication) { this.dropNextPublication = false; capture.status = 0; await route.abort("failed"); }
        else await json({ ok: true, revision: this.revision, ...publicationResponse(this.state as any) });
        await this.emit(published ? "round_started" : "standings_updated");
      } catch (error: any) { await json({ error: error.code, message: error.message }, 409); }
      return;
    }
    if (pathname === `${prefix}/live-state`) return json(this.snapshot());
    if (pathname === `${prefix}/players`) return json({ players: clone(this.state.players) });
    if (pathname === `${prefix}/meta`) return json({ tournamentName: this.state.tournamentName, name: this.state.tournamentName, venue: "Private fixture hall", format: this.state.format, rounds: 5, swissRounds: 5 });
    if (pathname === `/api/public/tournament/${this.state.tournamentId}`) return json({ ...clone(this.state), venue: "Private fixture hall", date: "2026-12-06" });
    if (pathname === `${prefix}/round` && method === "POST") {
      if (body?.round && body?.games) {
        const round = this.state.rounds.find(round => round.number === body.round);
        if (!round) this.commit({ ...this.state, currentRound: body.round, rounds: [...this.state.rounds, { number: body.round, status: "in_progress", games: body.games }], players: body.players ?? this.state.players });
      }
      await json({ ok: true, revision: this.revision, ...publicationResponse(this.state as any) });
      await this.emit("round_started"); return;
    }
    if (pathname === `${prefix}/end` && method === "POST") {
      if (this.state.status === "completed") return json({ ok: true, state: clone(this.state), revision: this.revision, alreadyCompleted: true, officialResults: this.state.officialResults });
      if (body.baseRevision !== this.revision) return json({ error: "revision_conflict", currentRevision: this.revision }, 409);
      try {
        const completed = prepareCompletedTournament(this.state as any, body.state as any) as unknown as DirectorState;
        this.commit(completed);
        this.announcements.push(officialCompletionPayload(completed as any));
        if (this.dropNextCompletion) { this.dropNextCompletion = false; capture.status = 0; await route.abort("failed"); }
        else await json({ ok: true, state: clone(this.state), revision: this.revision, officialResults: this.state.officialResults });
        await this.emit("tournament_ended");
      } catch (error: any) { await json({ error: error.code, message: error.message }, 409); }
      return;
    }
    if (pathname.includes("/api/push/")) return json({ sent: 0, failed: 0, count: 0, fixtureCapturedOnly: true });
    if (pathname.includes("/by-tournament/")) return json({ event: null });
    if (pathname.endsWith("/broadcast")) return json({ boards: [], statuses: [] });
    if (pathname.endsWith("/timer")) return json({ status: "idle" });
    if (pathname.endsWith("/public")) return json({ isPublic: false });
    // Deliberately deny/empty all unrelated APIs. Never fall through to a database.
    return json(method === "GET" ? { tournaments: [], events: [], clubs: [], players: [], items: [] } : { ok: true, fixtureCapturedOnly: true });
  }
}

async function session(browser: Browser, api: FixtureApi, host: boolean, viewport: { width: number; height: number }, theme = "light", freshPublic = false) {
  const context = await browser.newContext({ viewport, baseURL: "http://127.0.0.1:3000", reducedMotion: "reduce" });
  api.contexts.push(context);
  await context.route("**/api/**", route => api.route(route, host));
  await context.addInitScript(({ id, name, host, theme, format, freshPublic }) => {
    localStorage.setItem("theme", theme);
    localStorage.setItem("qa-fixture-session", host ? "host-only" : "participant-only");
    if (!freshPublic) localStorage.setItem("otb-tournament-registry-v1", JSON.stringify([{ id, name, format, venue: "Private fixture hall", date: "2026-12-06", inviteCode: "QA-PRIVATE", directorCode: host ? "DIR-QA-PRIVATE" : "", rounds: 5, swissRounds: 5, elimCutoff: 8, maxPlayers: 100, timeBase: 10, timeIncrement: 5, timePreset: "10+5", ratingSystem: "unrated", description: "Private synthetic browser audit", createdAt: new Date().toISOString() }]));
    if (host) localStorage.setItem("otb-director-sessions-v1", JSON.stringify([{ tournamentId: id, grantedAt: new Date().toISOString() }]));
    const streams: any[] = [];
    class FixtureEventSource {
      static CONNECTING = 0; static OPEN = 1; static CLOSED = 2;
      readyState = 1; url: string; onopen: any; onerror: any; onmessage: any; listeners = new Map<string, any[]>();
      constructor(url: string) { this.url = url; streams.push(this); setTimeout(() => this.onopen?.(new Event("open")), 30); }
      addEventListener(event: string, listener: any) { this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener]); }
      removeEventListener(event: string, listener: any) { this.listeners.set(event, (this.listeners.get(event) ?? []).filter(item => item !== listener)); }
      close() { this.readyState = 2; }
    }
    (window as any).EventSource = FixtureEventSource;
    (window as any).__qaEmit = (event: string, data: any) => { for (const stream of streams) if (stream.readyState === 1) for (const listener of stream.listeners.get(event) ?? []) listener(new MessageEvent(event, { data: JSON.stringify(data) })); };
  }, { id: api.state.tournamentId, name: api.state.tournamentName, host, theme, format: api.state.format, freshPublic });
  const page = await context.newPage();
  return { page, context };
}
const currentGames = (api: FixtureApi) => api.state.rounds.find(round => round.number === api.state.currentRound)!.games;
const nameOf = (api: FixtureApi, id: string) => api.state.players.find(player => player.id === id)!.name;
const playUrl = (api: FixtureApi, id: string) => `/tournament/${api.state.tournamentId}/play?username=${api.state.players.find(player => player.id === id)!.username}`;
async function hostOpen(page: Page, api: FixtureApi) {
  await page.goto(`/tournament/${api.state.tournamentId}/manage`, { waitUntil: "domcontentloaded" });
  await expect(page.getByText(api.state.tournamentName, { exact: true }).first()).toBeVisible();
  await expect.poll(async () => page.evaluate(id => JSON.parse(localStorage.getItem(`otb-director-state-v3-${id}`) ?? "null")?.state?.players?.length, api.state.tournamentId)).toBe(api.state.players.length);
}
async function home(page: Page) { const button = page.getByRole("button", { name: /^Home$/ }).first(); if (await button.count()) await button.click(); }
async function boardResult(page: Page, api: FixtureApi, game: Game, result: Result, correction = false) {
  await home(page);
  const card = page.locator(`[id="board-card-${game.id}"]`);
  await expect(card).toBeVisible();
  const button = result === "½-½" ? card.getByRole("button", { name: /^Draw/ }) : card.locator(`button[title="${nameOf(api, result === "1-0" ? game.whiteId : game.blackId)} wins"]`);
  await button.click();
  if (correction) await card.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(button).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => currentGames(api).find(candidate => candidate.id === game.id)?.result).toBe(result);
}
async function nextRound(page: Page, api: FixtureApi) {
  const next = api.state.currentRound + 1;
  await page.getByRole("button", { name: `Generate Round ${next}`, exact: true }).first().click();
  await expect.poll(() => api.state.currentRound).toBe(next);
}
async function review(page: Page) {
  await page.getByRole("button", { name: "Review & Publish Bracket", exact: true }).first().click();
  return page.getByRole("dialog", { name: "Review qualification" });
}
async function reviewGeometry(page: Page) {
  const dialog = page.getByRole("dialog", { name: "Review qualification" });
  const geometry = await dialog.evaluate(element => {
    const box = (node: Element) => { const { x, y, width, height, top, right, bottom, left } = node.getBoundingClientRect(); return { x, y, width, height, top, right, bottom, left }; };
    const header = element.querySelector("header")!;
    const footer = element.querySelector("footer")!;
    const body = header.nextElementSibling!;
    const controls = element.querySelector('[aria-label="Qualifying cutoff"]')!;
    const publish = Array.from(footer.querySelectorAll("button")).find(button => button.textContent?.trim() === "Publish bracket")!;
    const rect = publish.getBoundingClientRect();
    return { header: box(header), body: box(body), controls: box(controls), footer: box(footer), publish: box(publish), viewport: { width: innerWidth, height: innerHeight }, publishUnoccluded: publish.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)) };
  });
  expect(geometry.body.top).toBeGreaterThanOrEqual(geometry.header.bottom - 1);
  expect(geometry.body.bottom).toBeLessThanOrEqual(geometry.footer.top + 1);
  expect(geometry.controls.top).toBeGreaterThanOrEqual(geometry.header.bottom);
  expect(geometry.controls.bottom).toBeLessThanOrEqual(geometry.footer.top);
  expect(geometry.publish.left).toBeGreaterThanOrEqual(0);
  expect(geometry.publish.top).toBeGreaterThanOrEqual(0);
  expect(geometry.publish.right).toBeLessThanOrEqual(geometry.viewport.width);
  expect(geometry.publish.bottom).toBeLessThanOrEqual(geometry.viewport.height);
  expect(geometry.publish.height).toBeGreaterThanOrEqual(44);
  expect(geometry.publishUnoccluded).toBe(true);
  return geometry;
}
/** These existing tables expose names, not data IDs: map exact unique rendered
 * name spans back to fixture identities, never substring-match Player 1 / 10. */
async function firstThreeTableIds(page: Page, caption: string, api: FixtureApi) {
  const table = page.getByRole("table", { name: caption, exact: true });
  await expect(table).toBeVisible();
  return table.locator("tbody tr").evaluateAll((rows, players) => rows.slice(0, 3).map(row => {
    const names = Array.from(row.querySelectorAll('th[scope="row"] span')).map(span => span.textContent?.trim());
    return players.find(player => names.includes(player.name))?.id ?? null;
  }), api.state.players.map(({ id, name }) => ({ id, name })));
}
async function screenshot(page: Page, file: string) { await page.screenshot({ path: path.join(evidenceDir, file), fullPage: !/cutoff-confirmation|unresolved-draw/.test(file) }); }
async function resolve(page: Page, api: FixtureApi, game: Game, id: string) {
  const control = page.getByRole("region", { name: `Tiebreak for Board ${game.board}`, exact: true }).filter({ visible: true }).first();
  await control.getByLabel("Advancing player", { exact: true }).selectOption(id);
  await control.getByLabel("Playoff or ruling reason", { exact: true }).fill("Private QA playoff won; fixture ruling only");
  await control.getByRole("button", { name: "Record advancing player" }).click();
  await expect.poll(() => currentGames(api).find(candidate => candidate.id === game.id)?.advancingPlayerId).toBe(id);
}

function pendingSwiss(count: number) {
  const state = largeEventSwissFixture(count, 0);
  return { ...state, currentRound: 1, rounds: [{ number: 1, status: "in_progress" as const, games: generateSwissPairings(state.players, [], 1) }] };
}

test.describe("Large Event private authoritative fixture API audit", () => {
  test.setTimeout(180_000);
  test("five Swiss rounds via host UI, reload after three, revised cut, unresolved draw, consolation and upset podium", async ({ browser }, testInfo) => {
    const viewport = testInfo.project.name.includes("mobile") ? { width: 390, height: 844 } : { width: 1440, height: 1000 };
    const api = new FixtureApi(pendingSwiss(16));
    const host = await session(browser, api, true, viewport);
    const player = await session(browser, api, false, viewport);
    try {
      await hostOpen(host.page, api);
      await player.page.goto(playUrl(api, api.state.players[0].id));
      expect(await player.page.evaluate(() => localStorage.getItem("otb-director-sessions-v1"))).toBeNull();
      for (let round = 1; round <= 5; round++) {
        for (const game of clone(currentGames(api))) {
          if (game.whiteId === "BYE" || game.blackId === "BYE") continue;
          const white = api.state.players.find(player => player.id === game.whiteId)!;
          const black = api.state.players.find(player => player.id === game.blackId)!;
          await boardResult(host.page, api, game, round === 2 && game.board % 3 === 0 ? "½-½" : white.elo > black.elo ? "1-0" : "0-1");
        }
        if (round === 3) { await host.page.reload(); await expect.poll(() => api.state.swissRounds).toBe(5); expect(api.state.elimPhase).toBe("swiss"); }
        if (round < 5) await nextRound(host.page, api);
      }
      const before = getQualificationPreview(api.state, 8);
      const corrected = clone(currentGames(api).find(game => game.whiteId !== "BYE" && game.blackId !== "BYE")!);
      await boardResult(host.page, api, corrected, corrected.result === "1-0" ? "0-1" : "1-0", true);
      const contender = getQualificationPreview(api.state, 8).playerIds[2];
      const roster = host.page.getByRole("button", { name: /^Players/ }).first(); await roster.click();
      await host.page.getByRole("button", { name: `Withdraw ${nameOf(api, contender)} from future pairings`, exact: true }).filter({ visible: true }).first().click();
      await host.page.getByRole("button", { name: "Withdraw player", exact: true }).click();
      await expect.poll(() => api.state.players.find(player => player.id === contender)?.withdrawn).toBe(true);
      await home(host.page);
      const preview = getQualificationPreview(api.state, 8);
      expect(preview.playerIds).not.toEqual(before.playerIds);
      expect(preview.playerIds).not.toContain(contender);
      expect(api.state.rounds).toHaveLength(5);
      const dialog = await review(host.page);
      await expect(dialog).toContainText(preview.explanation);
      const reviewed = await dialog.locator("tbody tr[data-seed]").evaluateAll(rows => rows.map(row => ({ id: row.getAttribute("data-player-id"), seed: Number(row.getAttribute("data-seed")) })));
      expect(reviewed).toEqual(preview.playerIds.map((id, index) => ({ id, seed: index + 1 })));
      await screenshot(host.page, `${testInfo.project.name}-light-cutoff-confirmation-five-swiss-top8.png`);
      const last = preview.playerIds[7]; const outside = preview.standings[8].player.id;
      await player.page.goto(playUrl(api, last)); await expect(player.page.getByRole("heading", { name: "Awaiting bracket" })).toBeVisible();
      expect(await player.page.evaluate(() => localStorage.getItem("otb-director-sessions-v1"))).toBeNull();
      expect(await player.page.evaluate(() => localStorage.getItem("qa-fixture-session"))).toBe("participant-only");
      await dialog.getByRole("button", { name: "Publish bracket", exact: true }).click();
      await expect(dialog).toBeHidden();
      await expect.poll(() => api.state.bracketPublication?.playerIds).toEqual(preview.playerIds);
      const committed = clone(api.state);
      const publicationPut = api.captures.find(capture => capture.method === "PUT" && capture.body?.state?.bracketPublication);
      expect(publicationPut?.body.state.elimPlayers.map((player: any) => player.id)).toEqual(preview.playerIds);
      const retry = await host.page.evaluate(async ({ id, state, revision }) => (await fetch(`/api/tournament/${id}/state`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ state, baseRevision: revision }) })).json(), { id: api.state.tournamentId, state: committed, revision: api.revision - 1 });
      expect(retry.alreadyPublished).toBe(true); expect(api.state.rounds).toHaveLength(6);
      await player.page.goto(playUrl(api, outside));
      await expect(player.page.getByRole("heading", { name: "Swiss qualification complete" })).toBeVisible();
      await expect(player.page.getByRole("link", { name: "View bracket" })).toBeVisible();
      await screenshot(player.page, `${testInfo.project.name}-light-eliminated-player-outside-top8.png`);
      await player.page.goto(playUrl(api, last));
      await expect(player.page.locator("body")).toContainText(/Board|Quarter/);
      await home(host.page);
      const quarters = clone(currentGames(api));
      const drawn = quarters[0];
      await boardResult(host.page, api, drawn, "½-½");
      for (const game of quarters.slice(1)) await boardResult(host.page, api, game, preview.playerIds.indexOf(game.whiteId) < preview.playerIds.indexOf(game.blackId) ? "1-0" : "0-1");
      await host.page.reload();
      await expect(host.page.getByText("Tiebreak required", { exact: true }).filter({ visible: true }).first()).toBeVisible();
      expect(currentGames(api).flatMap(game => [game.whiteId, game.blackId])).not.toContain("BYE");
      await expect(host.page.getByRole("button", { name: "Generate Round 7", exact: true })).toHaveCount(0);
      await screenshot(host.page, `${testInfo.project.name}-light-unresolved-draw-quarterfinal-both-players-retained.png`);
      await player.page.goto(playUrl(api, drawn.whiteId));
      await expect(player.page.getByRole("heading", { name: "Tiebreak required" })).toBeVisible();
      await expect(player.page.locator("body")).toContainText(nameOf(api, drawn.blackId));
      const chosen = preview.playerIds.indexOf(drawn.whiteId) < preview.playerIds.indexOf(drawn.blackId) ? drawn.whiteId : drawn.blackId;
      await resolve(host.page, api, drawn, chosen);
      await host.page.reload(); await player.page.reload();
      await expect(player.page.getByRole("heading", { name: /Awaiting next assignment|Knockout complete/ })).toBeVisible();
      expect(currentGames(api).find(game => game.id === drawn.id)?.result).toBe("½-½");
      expect(getAdvancingPlayerId(currentGames(api).find(game => game.id === drawn.id)!)).toBe(chosen);
      await nextRound(host.page, api);
      const semis = clone(currentGames(api));
      expect(semis.map(game => [preview.playerIds.indexOf(game.whiteId) + 1, preview.playerIds.indexOf(game.blackId) + 1].sort((a, b) => a - b))).toEqual([[1, 4], [2, 3]]);
      expect(semis.flatMap(game => [game.whiteId, game.blackId])).not.toContain("BYE");
      for (const game of semis) await boardResult(host.page, api, game, preview.playerIds.indexOf(game.whiteId) < preview.playerIds.indexOf(game.blackId) ? "1-0" : "0-1");
      await nextRound(host.page, api);
      const finals = clone(currentGames(api));
      const final = finals.find(game => !game.isThirdPlace)!;
      const consolation = finals.find(game => game.isThirdPlace)!;
      expect(consolation).toBeTruthy();
      await player.page.goto(playUrl(api, consolation.whiteId)); await expect(player.page.locator("body")).toContainText(/Third-place|Third.Place/i);
      await boardResult(host.page, api, final, "½-½");
      await boardResult(host.page, api, consolation, "½-½");
      expect(getLargeEventOfficialResults(api.state).status).toBe("pending");
      await expect(host.page.getByRole("button", { name: "Complete Tournament", exact: true })).toHaveCount(0);
      const upsetWinner = preview.playerIds.indexOf(final.whiteId) > preview.playerIds.indexOf(final.blackId) ? final.whiteId : final.blackId;
      await resolve(host.page, api, final, upsetWinner);
      await resolve(host.page, api, consolation, consolation.whiteId);
      const official = getLargeEventOfficialResults(api.state);
      expect(official.status).toBe("resolved"); expect(official.placements[0].playerId).toBe(upsetWinner);
      // The real Director automatically commits completion on the last resolved game.
      await expect.poll(() => api.state.status).toBe("completed");
      expect(api.state.officialResults?.placements).toEqual(official.placements);
      expect(api.announcements).toHaveLength(1);
      const payload = api.announcements[0];
      expect(payload.podium.map((row: any) => row.playerId)).toEqual(official.placements.slice(0, 3).map(row => row.playerId));
      const endCapture = api.captures.find(capture => capture.pathname.endsWith("/end"));
      expect(endCapture?.body.baseRevision).toEqual(expect.any(Number));
      const completeRetry = await host.page.evaluate(async ({ id, body }) => (await fetch(`/api/tournament/${id}/end`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json(), { id: api.state.tournamentId, body: endCapture!.body });
      expect(completeRetry.alreadyCompleted).toBe(true); expect(api.announcements).toHaveLength(1);
      await player.page.goto(playUrl(api, upsetWinner));
      await expect(player.page.locator("body")).toContainText(nameOf(api, upsetWinner));
      await player.page.goto(`/tournament/${api.state.tournamentId}/results`);
      await expect(player.page.getByText("Champion", { exact: true })).toBeVisible();
      const ranks = await player.page.locator("table tbody tr").evaluateAll(rows => rows.slice(0, 3).map(row => row.textContent));
      for (let i = 0; i < 3; i++) expect(ranks[i]).toContain(nameOf(api, official.placements[i].playerId));
      await screenshot(player.page, `${testInfo.project.name}-light-final-podium-drawn-final-upset-consolation.png`);
      await testInfo.attach("fixture-api-captures", { body: JSON.stringify({ mode: "fixture-api-not-production-auth-or-database", revision: api.revision, announcements: api.announcements, captures: api.captures }, null, 2), contentType: "application/json" });
    } finally {
      await testInfo.attach("fixture-state-even-on-failure", { body: JSON.stringify({ mode: "private-fixture-api", state: api.state, revision: api.revision, captures: api.captures }, null, 2), contentType: "application/json" });
      await host.context.close(); await player.context.close();
    }
  });

  for (const theme of ["light", "dark"]) for (const count of [8, 31, 64, 100]) {
    test(`${count} players qualification cut, public bracket and 390/desktop containment (${theme})`, async ({ browser }, testInfo) => {
      const viewport = testInfo.project.name.includes("mobile") ? { width: 390, height: 844 } : { width: 1440, height: 1000 };
      const state = largeEventSwissFixture(count, 5); if (count === 100) state.elimCutoff = 64;
      const api = new FixtureApi(state);
      const host = await session(browser, api, true, viewport, theme);
      const player = await session(browser, api, false, viewport, theme);
      try {
        if (count === 31) expect(state.rounds.some(round => round.games.some(game => game.whiteId === "BYE" || game.blackId === "BYE"))).toBe(true);
        await hostOpen(host.page, api);
        const dialog = await review(host.page);
        await expect(dialog.getByRole("button", { name: `Top ${state.elimCutoff}`, exact: true })).toHaveAttribute("aria-pressed", "true");
        const geometry = await reviewGeometry(host.page);
        await testInfo.attach("qualification-dialog-geometry", { body: JSON.stringify(geometry, null, 2), contentType: "application/json" });
        await expect.poll(() => host.page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
        await screenshot(host.page, `${testInfo.project.name}-${theme}-cutoff-confirmation-${count}-players-top${state.elimCutoff}.png`);
        const ids = await dialog.locator("tbody tr[data-seed]").evaluateAll(rows => rows.map(row => row.getAttribute("data-player-id")));
        expect(ids).toHaveLength(state.elimCutoff!);
        await dialog.getByRole("button", { name: "Publish bracket", exact: true }).click();
        await expect(dialog).toBeHidden();
        expect(api.state.bracketPublication?.playerIds).toEqual(ids);
        await player.page.goto(`/tournament/${api.state.tournamentId}`);
        await expect(player.page.locator("body")).toContainText(/Bracket|Round of|Quarterfinal/i);
        await expect.poll(() => player.page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
        await screenshot(player.page, `${testInfo.project.name}-${theme}-published-bracket-${count}-players-top${state.elimCutoff}.png`);
        expect(currentGames(api)).toHaveLength(state.elimCutoff! / 2);
        expect(new Set(currentGames(api).flatMap(game => [game.whiteId, game.blackId])).size).toBe(state.elimCutoff);
      } finally { await host.context.close(); await player.context.close(); }
    });
  }

  test("100-player separate result acknowledgment and pairing publication delivery, three controlled samples", async ({ browser }, testInfo) => {
    const viewport = testInfo.project.name.includes("mobile") ? { width: 390, height: 844 } : { width: 1440, height: 1000 };
    const ack: number[] = [], publishDisplay: number[] = [];
    for (let sample = 0; sample < 3; sample++) {
      const api = new FixtureApi(pendingSwiss(100)); api.state.tournamentId += `-latency-${sample}`;
      const host = await session(browser, api, true, viewport);
      try {
        await hostOpen(host.page, api);
        const game = currentGames(api).find(game => game.result === "*")!;
        const button = host.page.locator(`[id="board-card-${game.id}"] button[title="${nameOf(api, game.whiteId)} wins"]`);
        await button.scrollIntoViewIfNeeded();
        const start = performance.now(); await button.click(); await expect(button).toHaveAttribute("aria-pressed", "true"); ack.push(performance.now() - start);
      } finally { await host.context.close(); }
      const state = largeEventSwissFixture(100, 5); state.tournamentId += `-delivery-${sample}`; state.elimCutoff = 64;
      const delivery = new FixtureApi(state);
      const hostDelivery = await session(browser, delivery, true, viewport);
      const participant = await session(browser, delivery, false, viewport);
      try {
        await hostOpen(hostDelivery.page, delivery);
        const qualifier = getQualificationPreview(state, 64).playerIds[0];
        await participant.page.goto(playUrl(delivery, qualifier)); await expect(participant.page.getByRole("heading", { name: "Awaiting bracket" })).toBeVisible();
        const dialog = await review(hostDelivery.page);
        const start = performance.now();
        await dialog.getByRole("button", { name: "Publish bracket", exact: true }).click();
        await expect(participant.page.locator("body")).toContainText(/Round of 64|Board 1|Board #?\d+/i);
        await expect(participant.page.getByRole("heading", { name: "Awaiting bracket" })).toHaveCount(0);
        publishDisplay.push(performance.now() - start);
        expect(await participant.page.evaluate(() => localStorage.getItem("otb-director-sessions-v1"))).toBeNull();
      } finally { await hostDelivery.context.close(); await participant.context.close(); }
    }
    const metrics = { mode: "private synthetic fixture API, not production latency", project: testInfo.project.name, viewport, sampleSizePerMetric: 3, conditions: "Local Vite preview at 127.0.0.1:3000; Chromium /usr/bin/chromium; two independent newContext sessions; 15ms delay per intercepted API request; synthetic EventSource trigger followed by actual live-state fetch; no network throttling; reduced motion; host acknowledgment excludes server persistence; pairing measurement starts at Publish bracket click and ends at visible participant assignment without refresh", hostResultAcknowledgmentMs: ack, publicationClickToParticipantDisplayMs: publishDisplay };
    console.log("LARGE_EVENT_FIXTURE_METRICS", JSON.stringify(metrics));
    fs.writeFileSync(path.join(evidenceDir, `${testInfo.project.name}-100-player-latency-samples.json`), JSON.stringify(metrics, null, 2) + "\n");
    await testInfo.attach("latency-conditions-and-samples", { body: JSON.stringify(metrics, null, 2), contentType: "application/json" });
  });
});

/** Independent fixture starts at the final to audit completion even if the UI's
 * earlier progression fails. Swiss/quarter/semi history is synthetic engine data;
 * drawn final/consolation score and advancing-player actions are actual host UI. */
function finalRoundFixture(): DirectorState {
  const swiss = largeEventSwissFixture(16, 5);
  const published = publishLargeEventBracket(swiss, getQualificationPreview(swiss, 8));
  if (!published.applied) throw new Error(published.reason);
  const state = clone(published.state);
  const seeds = state.bracketPublication!.playerIds;
  const favorites = (games: Game[]) => games.map(game => ({ ...game, result: (seeds.indexOf(game.whiteId) < seeds.indexOf(game.blackId) ? "1-0" : "0-1") as Result }));
  const quarter = state.rounds[state.rounds.length - 1]; quarter.games = favorites(quarter.games); quarter.status = "completed";
  const semiGames = favorites(generateEliminationNextRound(quarter.games, state.players, 7));
  state.rounds.push({ number: 7, status: "completed", games: semiGames });
  const final = generateEliminationNextRound(semiGames, state.players, 8);
  const consolation = generateThirdPlaceGame(semiGames, state.players, 8)!;
  state.rounds.push({ number: 8, status: "in_progress", games: [...final, consolation] });
  state.currentRound = 8; state.totalRounds = 8; state.elimRoundLabelText = "Final";
  return state;
}

for (const theme of ["light", "dark"]) {
  test(`independent drawn final upset and consolation, dropped completion response retry, official outlets (${theme})`, async ({ browser }, testInfo) => {
    test.setTimeout(90_000);
    const viewport = testInfo.project.name.includes("mobile") ? { width: 390, height: 844 } : { width: 1440, height: 1000 };
    const api = new FixtureApi(finalRoundFixture());
    const host = await session(browser, api, true, viewport, theme);
    const participant = await session(browser, api, false, viewport, theme);
    try {
      await hostOpen(host.page, api);
      const final = clone(currentGames(api).find(game => !game.isThirdPlace)!);
      const consolation = clone(currentGames(api).find(game => game.isThirdPlace)!);
      await participant.page.goto(playUrl(api, consolation.whiteId));
      await expect(participant.page.locator("body")).toContainText(/Third-place|Third.Place/i);
      await boardResult(host.page, api, final, "½-½");
      await boardResult(host.page, api, consolation, "½-½");
      await participant.page.goto(playUrl(api, final.whiteId));
      await expect(participant.page.getByRole("heading", { name: "Tiebreak required" })).toBeVisible();
      await host.page.reload();
      await expect(host.page.getByRole("region", { name: `Tiebreak for Board ${final.board}`, exact: true }).first()).toContainText("Both players remain");
      await screenshot(participant.page, `${testInfo.project.name}-${theme}-unresolved-draw-final-participant.png`);
      const champion = final.blackId; // Swiss seed #2 upsets seed #1 after recorded draw.
      const third = consolation.blackId; // Deliberately choose the less favored semifinal loser.
      await resolve(host.page, api, final, champion);
      api.dropNextCompletion = true; // The actual host auto-finalizes on the final resolution.
      await resolve(host.page, api, consolation, third);
      const official = getLargeEventOfficialResults(api.state);
      expect(official.placements.map(row => row.playerId)).toEqual([champion, final.whiteId, third, consolation.whiteId]);
      await participant.page.goto(playUrl(api, consolation.whiteId));
      await expect(participant.page.locator("body")).toContainText("You finished #4");
      await screenshot(participant.page, `${testInfo.project.name}-${theme}-consolation-loss-official-fourth-place.png`);
      await expect(host.page.getByRole("button", { name: "Retry finalization", exact: true })).toBeVisible();
      expect(api.announcements).toHaveLength(1);
      await host.page.getByRole("button", { name: "Retry finalization", exact: true }).click();
      await expect(host.page).toHaveURL(new RegExp(`/tournament/${api.state.tournamentId}/results`));
      expect(api.announcements).toHaveLength(1);
      expect(api.state.officialResults?.placements).toEqual(official.placements);
      expect(api.announcements[0].podium.map((row: any) => row.playerId)).toEqual([champion, final.whiteId, third]);
      expect(api.captures.filter(capture => capture.pathname.endsWith("/end"))).toHaveLength(2);
      expect(api.captures.filter(capture => capture.pathname.includes("tournament-complete"))).toHaveLength(0);
      await participant.page.goto(playUrl(api, champion));
      await expect(participant.page.locator("body")).toContainText("You finished #1");
      await screenshot(participant.page, `${testInfo.project.name}-${theme}-final-podium-participant-official-champion.png`);
      await participant.page.goto(`/tournament/${api.state.tournamentId}/results`);
      await expect(participant.page.getByText("Champion", { exact: true })).toBeVisible();
      await expect(participant.page.getByText("Swiss qualification history", { exact: true })).toBeVisible();
      const rankRows = await participant.page.locator("table tbody tr").evaluateAll(rows => rows.slice(0, 3).map(row => row.textContent));
      for (let index = 0; index < 3; index++) expect(rankRows[index]).toContain(nameOf(api, official.placements[index].playerId));
      await screenshot(participant.page, `${testInfo.project.name}-${theme}-final-podium-drawn-final-upset-consolation.png`);
      const podiumIds = official.placements.slice(0, 3).map(row => row.playerId);
      await hostOpen(host.page, api);
      await home(host.page);
      const banner = host.page.getByTestId("tournament-completion-banner");
      await expect(banner).toBeVisible();
      const bannerIds = await banner.getByRole("button", { name: /^Edit Test Player \d+$/ }).evaluateAll((buttons, players) => buttons.map(button => players.find(player => `Edit ${player.name}` === button.getAttribute("aria-label"))?.id ?? null), api.state.players.map(({ id, name }) => ({ id, name })));
      expect(bannerIds).toEqual(podiumIds); // Exact three names in official order; no Swiss/cumulative leader substituted.
      const bannerNames = await banner.locator("span").evaluateAll((spans, names) => spans.map(span => span.textContent?.trim()).filter(text => names.includes(text ?? "")), api.state.players.map(player => player.name));
      expect(bannerNames).toEqual(podiumIds.map(id => nameOf(api, id)));
      // Report must consume the hydrated full state, not recompute Swiss/cumulative rank.
      await host.page.goto(`/tournament/${api.state.tournamentId}/report`);
      await expect(host.page.getByRole("tab", { name: "Cross-Table", exact: true })).toBeVisible();
      await host.page.getByRole("tab", { name: "Cross-Table", exact: true }).click();
      expect(await firstThreeTableIds(host.page, "Player cross-table results", api)).toEqual(podiumIds);
      // Entirely new anonymous context: no director state, registry, or prior hydration.
      const publicPrint = await session(browser, api, false, viewport, theme, true);
      try {
        await publicPrint.page.goto(`/tournament/${api.state.tournamentId}/print`);
        expect(await publicPrint.page.evaluate(id => ({ director: localStorage.getItem("otb-director-sessions-v1"), state: localStorage.getItem(`otb-director-state-v3-${id}`), registry: localStorage.getItem("otb-tournament-registry-v1") }), api.state.tournamentId)).toEqual({ director: null, state: null, registry: null });
        await publicPrint.page.getByRole("button", { name: /Standings/ }).click();
        expect(await firstThreeTableIds(publicPrint.page, "Tournament standings", api)).toEqual(podiumIds);
        await publicPrint.page.getByRole("button", { name: /Bracket/ }).click();
        const bracket = publicPrint.page.locator(".print-section").filter({ has: publicPrint.page.getByRole("heading", { name: "Elimination Bracket", exact: true }) });
        await expect(bracket).toContainText("3 elimination rounds");
        const stageLabels = await bracket.locator("span.inline-block").allTextContents();
        expect(stageLabels.map(label => label.trim())).toEqual(["Quarterfinals", "Semifinals", "Final"]);
        const quarterColumn = bracket.getByText("Quarterfinals", { exact: true }).locator("../..");
        const quarterIds = await quarterColumn.locator("span").evaluateAll((spans, players) => spans.flatMap(span => { const player = players.find(player => player.name === span.textContent?.trim()); return player ? [player.id] : []; }), api.state.players.map(({ id, name }) => ({ id, name })));
        const firstKnockout = api.state.rounds.find(round => round.number === api.state.swissRounds! + 1)!;
        expect(quarterIds).toEqual(firstKnockout.games.flatMap(game => [game.whiteId, game.blackId]));
        expect(api.captures.some(capture => capture.pathname === `/api/public/tournament/${api.state.tournamentId}` && capture.status === 200)).toBe(true);
        await testInfo.attach("official-outlet-identities", { body: JSON.stringify({ podiumIds, bannerIds, bannerNames, firstKnockoutRound: firstKnockout.number, swissRoundsExcluded: api.state.swissRounds, quarterIds, stageLabels, publicPrintStorage: "no registry/director state/session" }, null, 2), contentType: "application/json" });
      } finally { await publicPrint.context.close(); }
      await testInfo.attach("completion-fixture-captured-payloads", { body: JSON.stringify({ limitation: "Club feed/push payload is the server projection helper captured in fixture memory; real DB/feed insertion and push transport not executed", official, announcements: api.announcements, captures: api.captures }, null, 2), contentType: "application/json" });
    } finally { await host.context.close(); await participant.context.close(); }
  });
}

test("normal standard Swiss and pre-existing demo entry checks, intercepted APIs only", async ({ browser }, testInfo) => {
  test.setTimeout(60_000);
  const viewport = testInfo.project.name.includes("mobile") ? { width: 390, height: 844 } : { width: 1440, height: 1000 };
  const state = pendingSwiss(8); state.format = "swiss"; state.tournamentId = "qa-private-standard-swiss"; delete state.elimPhase;
  const api = new FixtureApi(state); const host = await session(browser, api, true, viewport);
  try {
    await hostOpen(host.page, api);
    const game = clone(currentGames(api)[0]); await boardResult(host.page, api, game, "1-0");
    for (const other of clone(currentGames(api).slice(1))) await boardResult(host.page, api, other, "1-0");
    await nextRound(host.page, api); expect(api.state.format).toBe("swiss");
    await host.page.goto("/tournament/otb-demo-2026/manage");
    await expect(host.page.getByRole("heading", { name: "OTB!! Open 2026", exact: true })).toBeVisible();
    await expect(host.page.locator('[id^="board-card-"]').first()).toBeVisible();
    await host.page.goto("/tournament/otb-demo-2026/report"); await host.page.getByRole("tab", { name: "Cross-Table" }).click();
    await expect(host.page.getByRole("table", { name: "Player cross-table results" })).toBeVisible();
    await host.page.goto("/tournament/otb-demo-2026/print"); await host.page.getByRole("button", { name: /Wall Chart/ }).click();
    await expect(host.page.getByRole("table", { name: "Tournament wall chart" })).toBeVisible();
    expect(api.captures.filter(capture => capture.method !== "GET" && capture.pathname.includes("otb-demo-2026"))).toHaveLength(0);
  } finally { await host.context.close(); }
});

test("dropped bracket publication response retains reviewed IDs and retries one committed bracket", async ({ browser }, testInfo) => {
  test.setTimeout(45_000);
  const viewport = testInfo.project.name.includes("mobile") ? { width: 390, height: 844 } : { width: 1440, height: 1000 };
  const api = new FixtureApi(largeEventSwissFixture(16, 5));
  const host = await session(browser, api, true, viewport);
  const participant = await session(browser, api, false, viewport);
  try {
    await hostOpen(host.page, api);
    const expected = getQualificationPreview(api.state, 8).playerIds;
    await participant.page.goto(playUrl(api, expected[0]));
    await expect(participant.page.getByRole("heading", { name: "Awaiting bracket" })).toBeVisible();
    const dialog = await review(host.page);
    api.dropNextPublication = true;
    await dialog.getByRole("button", { name: "Publish bracket", exact: true }).click();
    await expect(dialog.getByRole("alert")).toContainText("could not be confirmed by the server");
    await expect(dialog.locator("tbody tr[data-seed]")).toHaveCount(8);
    expect(api.state.bracketPublication?.playerIds).toEqual(expected);
    await dialog.getByRole("button", { name: "Publish bracket", exact: true }).click();
    await expect(dialog).toBeHidden();
    expect(api.state.rounds).toHaveLength(6);
    expect(api.state.bracketPublication?.playerIds).toEqual(expected);
    await participant.page.reload();
    await expect(participant.page.getByRole("heading", { name: "Awaiting bracket" })).toHaveCount(0);
    await expect(participant.page.locator("body")).toContainText(/Board|Quarterfinal/);
    expect(await participant.page.evaluate(() => localStorage.getItem("otb-director-sessions-v1"))).toBeNull();
    await testInfo.attach("dropped-publication-captured-puts", { body: JSON.stringify(api.captures.filter(capture => capture.method === "PUT"), null, 2), contentType: "application/json" });
  } finally { await host.context.close(); await participant.context.close(); }
});
