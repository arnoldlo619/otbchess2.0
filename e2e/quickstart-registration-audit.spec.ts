/* eslint-disable @typescript-eslint/no-explicit-any -- Isolated heterogeneous HTTP, browser media and durable-storage fixtures; no production code uses this exception. */
import { expect, test, type Browser, type BrowserContext, type Page, type Route, type TestInfo } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { initialTournamentDocument } from "../server/tournamentConfig";
import { getTournamentRegistrationPolicy } from "../shared/tournamentRegistration";
import type { TournamentConfig } from "../client/src/lib/tournamentRegistry";

/** PRIVATE UI FIXTURE ONLY. Every /api/** is intercepted. No production auth,
 * database, provider, notification, checkout or SSE transport is contacted.
 * In-memory seat/key semantics exercise UI contracts, NOT DB transaction proof. */
const evidenceDir = path.resolve("docs/qa/quickstart-registration");
const originalsDir = "/home/ubuntu/quickstart-browser-originals";
fs.mkdirSync(evidenceDir, { recursive: true }); fs.mkdirSync(originalsDir, { recursive: true });
const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
type Capture = { method: string; pathname: string; body: any; status?: number; session: string; at: number };
type FixtureEvent = { config: TournamentConfig; state: any; revision: number; acknowledgments: Map<string, any> };
type Session = { context: BrowserContext; page: Page; name: string; host: boolean; authenticated: boolean };
const fixtureConfig = (changes: Partial<TournamentConfig> = {}): TournamentConfig => ({
  id: "private-quickstart-fixture", name: "Private Quickstart QA", inviteCode: "AB-CD_E7", directorCode: "DIR-PRIVATE-QA",
  venue: "Private fixture hall", date: "2026-12-06", description: "Synthetic isolated browser audit", format: "swiss", rounds: 5,
  maxPlayers: 16, timeBase: 10, timeIncrement: 5, timePreset: "10+5", ratingSystem: "chess.com", ratingType: "rapid",
  createdAt: "2026-12-06T00:00:00.000Z", ...changes,
});
class PrivateInMemoryFixtureApi {
  events = new Map<string, FixtureEvent>(); captures: Capture[] = []; unexpected: Capture[] = [];
  resolveFailures = 0; providerFailures = 0; providerNotFound = false; dropCreateAck = false; dropPlayerAck = false; interruptPlayer = false;
  savedStatus: "registered" | "checked_in" = "registered"; nextAction = "waiting_for_pairings";
  delayMs = 15;
  constructor(config = fixtureConfig()) { this.seed(config); }
  seed(config: TournamentConfig) {
    const event = { config: clone(config), state: initialTournamentDocument(config), revision: 1, acknowledgments: new Map<string, any>() };
    this.events.set(config.id, event); return event;
  }
  get primary() { return this.events.values().next().value as FixtureEvent; }
  async route(route: Route, session: Session) {
    const request = route.request(), pathname = new URL(request.url()).pathname, method = request.method();
    const body = request.postData() ? request.postDataJSON() : null;
    const capture: Capture = { method, pathname, body, session: session.name, at: performance.now() }; this.captures.push(capture);
    await sleep(this.delayMs);
    const json = async (payload: any, status = 200) => { capture.status = status; await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(payload) }); };
    const abort = async () => { capture.status = 0; await route.abort("failed"); };
    const user = { id: "910001", displayName: "Private fixture host", email: "", isGuest: true, isStaff: false, isPro: false };
    if (["/api/send", "/api/operational-metrics", "/api/client-errors"].includes(pathname)) return json({ ok: true, privateFixtureCapturedOnly: true });
    if (pathname === "/api/auth/me") return session.authenticated ? json({ user }) : json({ error: "private fixture anonymous" }, 401);
    if (pathname === "/api/auth/guest" && method === "POST" && session.host) { session.authenticated = true; return json({ user, token: "private-inmemory-fixture-not-real-auth" }); }
    if (pathname === "/api/auth/refresh" && session.authenticated) return json({ user });
    if (pathname === "/api/auth/user/tournaments" && method === "POST" && session.host) {
      if (!body.config || body.tournamentId !== body.config.id) return json({ error: "missing_full_config" }, 400);
      const alreadyCreated = this.events.has(body.tournamentId);
      const event = this.events.get(body.tournamentId) ?? this.seed(body.config);
      if (this.dropCreateAck) { this.dropCreateAck = false; return abort(); }
      return json({ ok: true, tournamentId: event.config.id, inviteCode: event.config.inviteCode, config: event.config, state: event.state, revision: event.revision, alreadyCreated });
    }
    // Parent confirmed the existing auth router owns the canonical public resolver.
    if (pathname.startsWith("/api/auth/join/resolve/")) {
      if (this.resolveFailures-- > 0) return abort();
      const code = decodeURIComponent(pathname.split("/").at(-1)!);
      const event = [...this.events.values()].find(event => [event.config.inviteCode, event.config.customSlug, event.config.id, "OLD2024"].includes(code));
      if (!event) return json({ error: "not_found" }, 404);
      return json({ ...event.config, tournamentId: event.config.id, config: { ...event.config, directorCode: "" }, status: event.state.status,
        count: event.state.players.length, playerCount: event.state.players.length, registrationPolicy: getTournamentRegistrationPolicy(event.config) });
    }
    if (/^\/api\/(chess|lichess)\/player\//.test(pathname)) {
      if (this.providerFailures-- > 0) return json({ error: "provider_unavailable" }, 503);
      if (this.providerNotFound) return json({ error: "not_found" }, 404);
      const username = pathname.split("/")[4];
      if (pathname.endsWith("/analysis")) return json({});
      if (pathname.includes("/lichess/")) return json({ id: username, username, profile: { realName: "Rated fixture player" }, perfs: { rapid: { rating: 1780, games: 30 }, blitz: { rating: 1660, games: 20 } } });
      return json({ profile: { username, name: "Rated fixture player", country: "https://api.chess.com/pub/country/US" }, stats: { chess_rapid: { last: { rating: 1780 } }, chess_blitz: { last: { rating: 1660 } } } });
    }
    const match = pathname.match(/^\/api\/tournament\/([^/]+)\/(.+)$/);
    if (match) {
      const event = this.events.get(decodeURIComponent(match[1])), action = match[2];
      if (!event) return json({ error: "not_found" }, 404);
      if (action === "players" && method === "POST") {
        if (this.interruptPlayer) { this.interruptPlayer = false; return abort(); }
        const previous = event.acknowledgments.get(body.registrationKey);
        if (previous) return json({ ...previous, alreadyRegistered: true, count: event.state.players.length });
        if (event.state.status !== "registration") return json({ error: "registration_closed" }, 409);
        if (event.state.players.length >= event.config.maxPlayers) return json({ error: "registration_full" }, 409);
        if (event.state.players.some((player: any) => player.username.toLowerCase() === body.player.username.toLowerCase())) return json({ error: "duplicate_player" }, 409);
        const player = { ...clone(body.player), checkedIn: this.savedStatus === "checked_in" };
        event.state.players.push(player); event.revision++;
        const ack = { ok: true, player, registrationStatus: this.savedStatus, alreadyRegistered: false, count: event.state.players.length, nextAction: this.nextAction };
        event.acknowledgments.set(body.registrationKey, ack);
        if (this.dropPlayerAck) { this.dropPlayerAck = false; return abort(); }
        return json(ack);
      }
      if (action === "players" && method === "GET") return json({ players: event.state.players });
      if (action === "state" && method === "GET") return json({ state: event.state, revision: event.revision, updatedAt: "2099-01-01T00:00:00.000Z" });
      if (action === "state" && method === "PUT" && session.host) {
        // Do not let stale director autosaves erase the fixture's authoritative roster.
        event.state = { ...body.state, players: clone(event.state.players) }; event.revision++;
        return json({ ok: true, revision: event.revision });
      }
      if (action === "live-state") return json({ ...event.state, revision: event.revision });
      if (action === "meta") return json({ ...event.config, tournamentName: event.config.name });
      if (action === "timer") return json({ status: "idle" });
      if (action === "public") return json({ isPublic: false });
      if (action === "broadcast") return json({ boards: [], statuses: [] });
    }
    if (method === "GET" && pathname.startsWith("/api/public/tournament/")) {
      const event = this.events.get(pathname.split("/").at(-1)!); return event ? json({ ...event.config, ...event.state }) : json({}, 404);
    }
    if (method === "GET") return json({ tournaments: [], clubs: [], events: [], items: [], players: [], event: null });
    this.unexpected.push(capture); return json({ error: "unhandled_private_fixture_write" }, 501);
  }
}
async function session(browser: Browser, api: PrivateInMemoryFixtureApi, name: string, host = false, width = 390, theme = "light", seed?: Record<string, unknown>): Promise<Session> {
  const context = await browser.newContext({ viewport: { width, height: width >= 1000 ? 1000 : 844 }, hasTouch: true, baseURL: "http://127.0.0.1:3000", reducedMotion: "reduce", serviceWorkers: "block",
    // iOS install eligibility is available on first paint, not only after a synthetic event.
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1" });
  const result = { context, page: null as unknown as Page, name, host, authenticated: false };
  await context.route("**/api/**", route => api.route(route, result));
  await context.addInitScript(({ theme, seed }) => {
    localStorage.setItem("theme", theme);
    // Each context begins empty except theme and explicitly labelled draft/host fixture seeds.
    if (!sessionStorage.getItem("qa-seeded")) { for (const [key, value] of Object.entries(seed ?? {})) localStorage.setItem(key, JSON.stringify(value)); sessionStorage.setItem("qa-seeded", "yes"); }
    class FixtureEventSource extends EventTarget {
      readyState = 1; static OPEN = 1; onopen: any = null; onerror: any = null; onmessage: any = null;
      constructor(public url: string) { super(); setTimeout(() => this.onopen?.(new Event("open")), 20); }
      close() { this.readyState = 2; }
    }
    (window as any).EventSource = FixtureEventSource;
    const observer = new MutationObserver(() => {
      if (/^\/join(?:\/|$)/.test(location.pathname) && document.querySelector('[role="complementary"]')) (window as any).__qaJoinBannerSeen = true;
    });
    observer.observe(document, { childList: true, subtree: true });
    document.addEventListener("click", event => { (window as any).__qaLastTap = (event.target as Element)?.closest("button")?.textContent?.trim(); }, true);
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", { configurable: true, value: async () => { throw new DOMException("Private simulated denial", "NotAllowedError"); } });
  }, { theme, seed });
  result.page = await context.newPage(); return result;
}
async function save(page: Page, name: string) { await page.screenshot({ path: path.join(originalsDir, `${name}.png`), fullPage: false }); }
async function assertNoBlockingToast(page: Page) {
  // Inline recovery must be immediately usable, without moving the pointer,
  // forcing clicks, or waiting for an eight-second notification expiry.
  await expect(page.locator('[data-sonner-toast][data-visible="true"]')).toHaveCount(0, { timeout: 500 });
}
async function evidence(info: TestInfo, api: PrivateInMemoryFixtureApi, extra: object = {}) {
  const data = { mode: "private in-memory fixture API only; not production auth/database/transaction proof", ...extra, captures: api.captures, unexpectedWrites: api.unexpected,
    events: [...api.events.values()].map(event => ({ config: event.config, state: event.state, revision: event.revision })) };
  fs.writeFileSync(path.join(evidenceDir, `${info.title.replace(/[^a-zA-Z0-9]+/g, "-")}.json`), JSON.stringify(data, null, 2) + "\n");
  await info.attach("private-fixture-evidence", { body: JSON.stringify(data, null, 2), contentType: "application/json" });
  expect(api.unexpected).toEqual([]);
}
const visibleButton = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" }).filter({ visible: true }).first();
async function tap(page: Page, name: string | RegExp) {
  const button = visibleButton(page, name); await button.scrollIntoViewIfNeeded();
  const geometry = await button.evaluate(element => { const box = element.getBoundingClientRect(); return { x: box.x + box.width / 2, y: box.y + box.height / 2, width: box.width, height: box.height, unoccluded: element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)) }; });
  expect(geometry.unoccluded).toBe(true); expect(geometry.height).toBeGreaterThanOrEqual(44);
  await page.touchscreen.tap(geometry.x, geometry.y); return geometry;
}
async function quickstartReview(page: Page) {
  for (const name of ["Date & venue", "Competition", "Clock", "Ratings", "Review & create"]) {
    await tap(page, "Continue");
    await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  }
}
async function resolved(page: Page, api: PrivateInMemoryFixtureApi, manual = false, code = "AB-CD_E7") {
  await page.goto(manual ? "/join" : `/join/${code}`);
  if (manual) { await page.getByLabel("Tournament Code", { exact: true }).fill(code); await visibleButton(page, "Continue").click(); }
  await expect(page.getByRole("heading", { name: api.primary.config.name, exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /I don’t have a/ })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("otb-director-sessions-v1"))).toBeNull();
}
async function reviewManual(page: Page, name = "Manual QA Player") {
  await page.getByLabel("Player Name", { exact: true }).fill(name);
  await page.getByRole("button", { name: /I don’t have a/ }).click();
  await expect(page.getByRole("button", { name: /I don’t have a/ })).toHaveAttribute("aria-pressed", "true");
  await page.getByLabel("Your ELO rating", { exact: true }).fill("1650");
  await visibleButton(page, "Continue").click(); await expect(page.getByRole("heading", { name: "Review your registration" })).toBeVisible();
}
async function directorSession(browser: Browser, api: PrivateInMemoryFixtureApi) {
  const config = api.primary.config;
  const host = await session(browser, api, "director", true, 1440, "light", { "otb-tournament-registry-v1": [config], "otb-director-sessions-v1": [{ tournamentId: config.id, grantedAt: new Date().toISOString() }] });
  await host.page.goto(`/tournament/${config.id}/manage`); return host;
}
async function assertDirectorRoster(host: Session, api: PrivateInMemoryFixtureApi) {
  await host.page.reload(); await visibleButton(host.page, /^Players/).click();
  for (const player of api.primary.state.players) await expect(host.page.getByText(player.name, { exact: true }).filter({ visible: true }).first()).toBeVisible();
  const local = await host.page.evaluate(id => JSON.parse(localStorage.getItem(`otb-director-state-v3-${id}`) ?? "null"), api.primary.config.id);
  expect(local.state.players.map((player: any) => ({ id: player.id, checkedIn: player.checkedIn }))).toEqual(api.primary.state.players.map((player: any) => ({ id: player.id, checkedIn: player.checkedIn })));
}

test.describe("Quickstart registration private browser audit", () => {
  test.setTimeout(90_000);
  test("A default Quickstart independent invite and three controlled timing samples", async ({ browser }, info) => {
    const samples: object[] = [];
    for (const [index, width] of [390, 487, 390].entries()) {
      const api = new PrivateInMemoryFixtureApi(); const host = await session(browser, api, `host-${index}`, true, width); let participant: Session | undefined;
      try {
        await host.page.goto("/?action=create"); await expect(host.page.getByRole("dialog", { name: "Create a Tournament", exact: true })).toBeVisible();
        const start = performance.now(); await host.page.getByRole("button", { name: "Quickstart. Quick setup", exact: true }).click();
        await host.page.getByLabel("Tournament name", { exact: true }).fill(`Private quick sample ${index + 1}`);
        await quickstartReview(host.page);
        await expect(host.page.getByText("10+5", { exact: true }).first()).toBeVisible();
        await expect(host.page.getByRole("region", { name: "Review & create", exact: true })).toContainText("Swiss · 5 rounds");
        await expect(host.page.getByRole("region", { name: "Review & create", exact: true })).toContainText("16 players");
        expect(api.captures.filter(item => item.pathname === "/api/auth/guest")).toHaveLength(0);
        if (index === 0) await save(host.page, "quickstart-mobile-light");
        await tap(host.page, "Create tournament");
        await expect(host.page.getByRole("region", { name: "Tournament invite" })).toBeVisible();
        const created = [...api.events.values()].find(event => event.config.name === `Private quick sample ${index + 1}`)!;
        expect(created.config).toMatchObject({ format: "swiss", rounds: 5, maxPlayers: 16, timeBase: 10, timeIncrement: 5, timePreset: "10+5" });
        await expect(host.page.getByTestId("tournament-invite-code")).toHaveText(created.config.inviteCode);
        await expect(host.page.getByRole("button", { name: "Copy link", exact: true })).toBeVisible();
        const qr = host.page.getByRole("img", { name: `Scan to join ${created.config.name}`, exact: true }); await expect(qr).toBeVisible();
        participant = await session(browser, api, `clean-participant-${index}`, false, width);
        await participant.page.goto(`/join/${created.config.inviteCode}`); await expect(participant.page.getByRole("heading", { name: created.config.name, exact: true })).toBeVisible();
        const elapsedMs = performance.now() - start;
        expect(await participant.page.evaluate(() => localStorage.getItem("otb-director-sessions-v1"))).toBeNull();
        samples.push({ width, height: width >= 1000 ? 1000 : 844, elapsedMs, sample: index + 1 });
        await visibleButton(host.page, "Go to Tournament").click(); await expect(host.page).toHaveURL(new RegExp(`/tournament/${created.config.id}/manage`));
        await expect.poll(() => host.page.evaluate(id => JSON.parse(localStorage.getItem(`otb-director-state-v3-${id}`) ?? "null")?.state?.timeBase, created.config.id)).toBe(10);
        await evidence(info, api, { samples });
      } finally { await participant?.context.close(); await host.context.close(); }
    }
    fs.writeFileSync(path.join(evidenceDir, "timing-samples.json"), JSON.stringify({ method: "Node monotonic performance.now before actual mode click to event heading visible in newly created independent participant context; automated typing, local Vite and 15ms fixture APIs; includes second-context startup", browser: "installed Chromium /usr/bin/chromium", realDevice: false, firstTimeHumans: false, sampleSize: samples.length, samples }, null, 2) + "\n");
  });

  test("A customized resumed Quickstart preserves deliberate settings and lost create acknowledgment", async ({ browser }, info) => {
    const api = new PrivateInMemoryFixtureApi(); const host = await session(browser, api, "custom-host", true); let participant: Session | undefined;
    try {
      await host.page.goto("/?action=create"); await host.page.getByRole("button", { name: "Quickstart. Quick setup", exact: true }).click();
      await host.page.getByLabel("Tournament name", { exact: true }).fill("Private custom resumed"); await tap(host.page, "Continue");
      await host.page.getByLabel("Tournament location", { exact: true }).fill("Retained private venue"); await tap(host.page, "Continue");
      await host.page.getByLabel("Tournament Rounds", { exact: true }).selectOption("7"); await host.page.getByLabel("Maximum Players", { exact: true }).selectOption("24");
      await tap(host.page, "Continue"); await host.page.getByRole("button", { name: "15+10 Rapid", exact: true }).click();
      await tap(host.page, "Continue"); await tap(host.page, "Continue");
      await host.page.reload(); await expect(host.page.getByRole("region", { name: "Review & create", exact: true })).toContainText("Private custom resumed");
      await expect(host.page.getByRole("region", { name: "Review & create", exact: true })).toContainText("Swiss · 7 rounds");
      await expect(host.page.getByRole("region", { name: "Review & create", exact: true })).toContainText("24 players");
      await expect(host.page.getByText("15+10", { exact: true })).toBeVisible();
      await host.page.getByRole("navigation", { name: "Tournament setup steps" }).getByRole("button", { name: /Name & cover$/ }).click();
      await visibleButton(host.page, "Back to options").click(); await host.page.getByRole("button", { name: "Quickstart. Quick setup", exact: true }).click();
      await expect(host.page.getByLabel("Tournament name", { exact: true })).toHaveValue("Private custom resumed");
      await quickstartReview(host.page);
      await expect(host.page.getByRole("region", { name: "Review & create", exact: true })).toContainText("24 players");
      api.dropCreateAck = true; await tap(host.page, "Create tournament"); await expect(host.page.getByText("Sharing is not ready yet", { exact: true })).toBeVisible();
      const first = api.captures.find(item => item.pathname === "/api/auth/user/tournaments" && item.method === "POST")!;
      const pending = await host.page.evaluate(() => JSON.parse(localStorage.getItem("otb-tournament-wizard-draft-v1:standalone") ?? "null"));
      expect(pending.data.data.creationConfig.id).toBe(first.body.tournamentId);
      await host.page.reload(); await visibleButton(host.page, "Retry").click(); await expect(host.page.getByRole("region", { name: "Tournament invite" })).toBeVisible();
      const posts = api.captures.filter(item => item.pathname === "/api/auth/user/tournaments" && item.method === "POST"); expect(posts).toHaveLength(2); expect(posts[1].body.config).toEqual(posts[0].body.config);
      const created = api.events.get(first.body.tournamentId)!; expect(created.config).toMatchObject({ rounds: 7, maxPlayers: 24, timeBase: 15, timeIncrement: 10, venue: "Retained private venue" });
      participant = await session(browser, api, "custom-clean-participant"); await participant.page.goto(`/join/${created.config.inviteCode}`); await expect(participant.page.getByRole("heading", { name: created.config.name })).toBeVisible();
      await visibleButton(host.page, "Go to Tournament").click(); await expect(host.page).toHaveURL(new RegExp(`/tournament/${created.config.id}/manage`)); await evidence(info, api);
    } finally { await participant?.context.close(); await host.context.close(); }
  });

  test("A older Large Event draft explicit Quickstart reset retains name venue not elimination capacity", async ({ browser }, info) => {
    const api = new PrivateInMemoryFixtureApi(); const config = fixtureConfig({ name: "Retained Large draft", venue: "Retained Large venue", format: "swiss_elim", rounds: 9, maxPlayers: 100, swissRounds: 9, elimCutoff: 32 });
    const host = await session(browser, api, "large-switch-host", true, 390, "light", { "otb-tournament-wizard-draft-v1:standalone": { version: 1, updatedAt: Date.now(), data: { mode: "quickstart", step: 3, data: { ...config } } } });
    try {
      await host.page.goto("/?action=create"); await expect(host.page.getByLabel("Tournament Format", { exact: true })).toHaveValue("swiss_elim");
      await host.page.keyboard.press("Escape");
      await host.page.getByRole("button", { name: "Quickstart. Quick setup", exact: true }).click();
      await expect(host.page.getByLabel("Tournament name", { exact: true })).toHaveValue(config.name);
      await tap(host.page, "Continue"); await expect(host.page.getByLabel("Tournament location", { exact: true })).toHaveValue(config.venue);
      await tap(host.page, "Continue");
      await expect(host.page.getByLabel("Tournament Format", { exact: true })).toHaveValue("swiss");
      await expect(host.page.getByLabel("Tournament Rounds", { exact: true })).toHaveValue("5");
      await expect(host.page.getByLabel("Maximum Players", { exact: true })).toHaveValue("16");
      for (const name of ["Clock", "Ratings", "Review & create"]) { await tap(host.page, "Continue"); await expect(host.page.getByRole("heading", { name, exact: true })).toBeVisible(); }
      await tap(host.page, "Create tournament"); await expect(host.page.getByRole("region", { name: "Tournament invite" })).toBeVisible();
      const created = [...api.events.values()].find(event => event.config.name === config.name)!;
      expect(created.config).toMatchObject({ format: "swiss", rounds: 5, maxPlayers: 16, name: config.name, venue: config.venue });
      for (const key of ["swissRounds", "swissPhaseRounds", "elimCutoff"]) expect((created.config as any)[key]).toBeUndefined();
      await visibleButton(host.page, "Go to Tournament").click(); await expect(host.page).toHaveURL(new RegExp(`/tournament/${created.config.id}/manage`)); await evidence(info, api);
    } finally { await host.context.close(); }
  });

  test("B typed paste URL direct QR all preserve AB-CD_E7 plus old demo invalid retry denied camera", async ({ browser }, info) => {
    const api = new PrivateInMemoryFixtureApi(); const outcomes: object[] = [];
    for (const method of ["typed", "paste-bare", "paste-url", "direct", "qr"]) {
      const user = await session(browser, api, `parity-${method}`);
      try {
        await user.page.goto(method === "direct" ? "/join/AB-CD_E7" : "/join");
        if (["paste-bare", "paste-url"].includes(method)) {
          await user.page.getByLabel("Tournament Code", { exact: true }).evaluate((element, text) => { const data = new DataTransfer(); data.setData("text/plain", text); element.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true })); }, method === "paste-bare" ? "  \n AB-CD_E7 \t " : " https://chessotb.club/join/AB-CD_E7?source=qa ");
          await expect(user.page.getByLabel("Tournament Code", { exact: true })).toHaveValue("AB-CD_E7");
          await visibleButton(user.page, "Continue").click();
        } else if (method === "typed") { await user.page.getByLabel("Tournament Code", { exact: true }).pressSequentially("AB-CD_E7"); await visibleButton(user.page, "Continue").click(); }
        else if (method === "qr") {
          const qrData = fs.readFileSync(path.join(evidenceDir, "qr-payload-fixture.png")).toString("base64");
          await user.page.evaluate(async qrData => {
            const image = new Image(); image.src = `data:image/png;base64,${qrData}`; await image.decode();
            const canvas = document.createElement("canvas"); canvas.width = image.width; canvas.height = image.height; canvas.getContext("2d")!.drawImage(image, 0, 0);
            (window as any).__qaQrCanvas = canvas;
            (window as any).__qaQrTimer = setInterval(() => canvas.getContext("2d")!.drawImage(image, 0, 0), 80);
            Object.defineProperty(navigator.mediaDevices, "getUserMedia", { configurable: true, value: async () => canvas.captureStream(10) });
          }, qrData);
          await visibleButton(user.page, "Scan QR code").click();
        }
        await expect(user.page.getByRole("heading", { name: api.primary.config.name, exact: true })).toBeVisible();
        const registry = await user.page.evaluate(() => JSON.parse(localStorage.getItem("otb-tournament-registry-v1") ?? "[]")); expect(registry[0].id).toBe(api.primary.config.id);
        outcomes.push({ method, tournamentId: registry[0].id });
      } finally { await user.context.close(); }
    }
    const user = await session(browser, api, "parity-recovery");
    try {
      await resolved(user.page, api, false, "OLD2024");
      await user.page.goto("/join"); await visibleButton(user.page, /Try the demo/).click(); await expect(user.page.getByText("Demo · no live roster submission")).toBeVisible();
      await user.page.goto("/join/INVALID-CODE"); await expect(user.page.getByRole("heading", { name: "Tournament Not Found" })).toBeVisible(); await expect(user.page.getByRole("button", { name: "Enter code manually", exact: true })).toBeVisible();
      api.resolveFailures = 1; await user.page.goto("/join/AB-CD_E7"); await expect(user.page.getByRole("heading", { name: "Could not load tournament" })).toBeVisible(); await visibleButton(user.page, "Try again").click(); await expect(user.page.getByRole("heading", { name: api.primary.config.name })).toBeVisible();
      const denied = await session(browser, api, "camera-denied-clean");
      try { await denied.page.goto("/join"); await visibleButton(denied.page, "Scan QR code").click(); await expect(denied.page.getByText("Camera unavailable", { exact: true })).toBeVisible(); await visibleButton(denied.page, "Enter code manually").click(); await expect(denied.page.getByLabel("Tournament Code", { exact: true })).toBeVisible(); }
      finally { await denied.context.close(); }
      await evidence(info, api, { parity: outcomes, qr: "Actual jsQR decoding of generated invite URL in canvas-capture simulated camera stream; no physical camera" });
    } finally { await user.context.close(); }
  });

  test("C rated and manual via direct and code paths provider retry saved confirmation director refresh", async ({ browser }, info) => {
    const api = new PrivateInMemoryFixtureApi(); const host = await directorSession(browser, api);
    try {
      for (const route of ["direct", "manual-code"]) for (const kind of ["rated", "manual"]) {
        const user = await session(browser, api, `${route}-${kind}`);
        try {
          await resolved(user.page, api, route === "manual-code");
          const name = `QA ${route} ${kind}`;
          if (kind === "manual") await reviewManual(user.page, name);
          else {
            await user.page.getByLabel("Player Name", { exact: true }).fill(name); await user.page.getByLabel("Chess.com username", { exact: true }).fill(`qa-${route}`);
            if (route === "direct") api.providerFailures = 1;
            await visibleButton(user.page, "Continue").click();
            if (route === "direct") { await expect(user.page.getByRole("alert")).toContainText("temporarily unavailable"); await expect(user.page.getByLabel("Player Name", { exact: true })).toHaveValue(name); await expect(user.page.getByLabel("Chess.com username", { exact: true })).toHaveValue(`qa-${route}`); await assertNoBlockingToast(user.page); await visibleButton(user.page, "Retry lookup").click(); }
            await expect(user.page.getByRole("heading", { name: "Review your registration" })).toBeVisible();
          }
          await tap(user.page, "Confirm registration"); await expect(user.page.getByRole("heading", { name: "Registered", exact: true })).toBeVisible();
          await expect(user.page.getByRole("heading", { name: "Waiting for pairings", exact: true })).toBeVisible();
          if (kind === "manual" && route === "direct") await save(user.page, "registration-success-mobile-light");
          await user.page.reload(); await expect(user.page.getByRole("heading", { name: "Registered", exact: true })).toBeVisible();
          const saved = await user.page.evaluate(id => JSON.parse(localStorage.getItem("otb_registration_attempts_v1") ?? "{}")[id], api.primary.config.id);
          expect(saved.acknowledgment.player.id).toBe(api.primary.state.players.find((player: any) => player.name === name).id); expect(saved.acknowledgment.registrationStatus).toBe("registered");
        } finally { await user.context.close(); }
      }
      expect(api.primary.state.players).toHaveLength(4); await assertDirectorRoster(host, api); await evidence(info, api);
    } finally { await host.context.close(); }
  });

  test("C interrupted and lost ACK reload closed full replay double tap distinct same-name manual", async ({ browser }, info) => {
    const api = new PrivateInMemoryFixtureApi(fixtureConfig({ maxPlayers: 1 })); const user = await session(browser, api, "lost-ack");
    try {
      await resolved(user.page, api); await reviewManual(user.page, "Same Name"); api.interruptPlayer = true;
      await tap(user.page, "Confirm registration"); await expect(user.page.getByRole("alert")).toContainText("Could Not Register"); expect(api.primary.state.players).toHaveLength(0);
      await assertNoBlockingToast(user.page);
      api.dropPlayerAck = true; await visibleButton(user.page, "Retry registration").click(); await expect(user.page.getByRole("alert")).toContainText("Could Not Register"); expect(api.primary.state.players).toHaveLength(1);
      api.primary.state.status = "in_progress"; await user.page.reload(); await expect(user.page.getByRole("heading", { name: "Review your registration" })).toBeVisible();
      const retry = visibleButton(user.page, "Retry registration"); await expect(retry).toBeEnabled();
      await retry.evaluate(element => { (element as HTMLButtonElement).click(); (element as HTMLButtonElement).click(); });
      await expect(user.page.getByRole("heading", { name: "Registered", exact: true })).toBeVisible(); expect(api.primary.state.players).toHaveLength(1);
      const posts = api.captures.filter(item => item.pathname.endsWith("/players") && item.method === "POST"); expect(posts).toHaveLength(3); expect(posts[1].body).toEqual(posts[0].body); expect(posts[2].body).toEqual(posts[0].body);
      api.primary.state.status = "registration"; api.primary.config.maxPlayers = 4;
      await visibleButton(user.page, "Register another person").click(); await user.page.reload(); await reviewManual(user.page, "Same Name"); await visibleButton(user.page, "Confirm registration").click();
      await expect(user.page.getByRole("heading", { name: "Registered", exact: true })).toBeVisible(); expect(api.primary.state.players).toHaveLength(2);
      expect(new Set(api.primary.state.players.map((player: any) => player.id)).size).toBe(2); expect(new Set(api.primary.state.players.map((player: any) => player.username)).size).toBe(2);
      await evidence(info, api, { limitation: "Seat and replay semantics are controlled in-memory UI fixtures, not DB transaction proof" });
    } finally { await user.context.close(); }
  });

  test("C last-seat race closed full fresh rejection checked-in and Large Quads shared smoke", async ({ browser }, info) => {
    const api = new PrivateInMemoryFixtureApi(fixtureConfig({ maxPlayers: 1 })); const one = await session(browser, api, "last-seat-one"), two = await session(browser, api, "last-seat-two");
    try {
      await Promise.all([resolved(one.page, api), resolved(two.page, api, true)]); await Promise.all([reviewManual(one.page, "Seat One"), reviewManual(two.page, "Seat Two")]);
      await Promise.all([visibleButton(one.page, "Confirm registration").click(), visibleButton(two.page, "Confirm registration").click()]);
      await expect.poll(() => api.primary.state.players.length).toBe(1); const winner = api.primary.state.players[0].name === "Seat One" ? one : two, loser = winner === one ? two : one;
      await expect(winner.page.getByRole("heading", { name: "Registered", exact: true })).toBeVisible(); await expect(loser.page.getByRole("alert")).toContainText("Tournament Full");
      await loser.page.reload(); await expect(loser.page.getByRole("heading", { name: "Tournament Full", exact: true })).toBeVisible();
      api.primary.state.status = "completed"; await loser.page.reload(); await expect(loser.page.getByRole("heading", { name: "Registration Closed", exact: true })).toBeVisible();
      for (const format of ["swiss_elim", "quads"] as const) {
        const config = fixtureConfig({ id: `private-${format}`, inviteCode: format === "quads" ? "QAQUADS" : "QALARGE", name: `Private ${format} smoke`, format, rounds: 3, maxPlayers: 16 }); api.seed(config);
        const player = await session(browser, api, `smoke-${format}`); api.savedStatus = "checked_in"; api.nextAction = "view_my_board";
        try { await player.page.goto(`/join/${config.inviteCode}`); await expect(player.page.getByRole("heading", { name: config.name })).toBeVisible(); await reviewManual(player.page, `QA ${format}`); await visibleButton(player.page, "Confirm registration").click(); await expect(player.page.getByRole("heading", { name: "Checked in", exact: true })).toBeVisible(); await expect(player.page.getByRole("button", { name: "View my board", exact: true })).toBeVisible(); await player.page.reload(); await expect(player.page.getByRole("heading", { name: "Checked in", exact: true })).toBeVisible(); expect(api.events.get(config.id)!.state.players[0].checkedIn).toBe(true); }
        finally { await player.context.close(); }
      }
      await evidence(info, api, { limitation: "Last-seat response ordering is simulated UI fixture authority, not database concurrency proof" });
    } finally { await one.context.close(); await two.context.close(); }
  });

  test("D desktop host primary action remains a 44px unobstructed touch target", async ({ browser }, info) => {
    const api = new PrivateInMemoryFixtureApi(); const host = await session(browser, api, "desktop-host-target", true, 1440);
    try {
      await host.page.goto("/?action=create"); await host.page.getByRole("button", { name: "Quickstart. Quick setup", exact: true }).click();
      await host.page.getByLabel("Tournament name", { exact: true }).fill("Private desktop target audit");
      await quickstartReview(host.page);
      const geometry = await visibleButton(host.page, "Create tournament").boundingBox();
      await evidence(info, api, { viewport: { width: 1440, height: 1000 }, geometry });
      await tap(host.page, "Create tournament"); await expect(host.page.getByRole("region", { name: "Tournament invite" })).toBeVisible();
    } finally { await host.context.close(); }
  });

  for (const width of [390, 487, 1440]) for (const theme of ["light", "dark"]) {
    test(`D ${width}px ${theme} actual taps install eligible keyboard safe-area validation no overflow`, async ({ browser }, info) => {
      const api = new PrivateInMemoryFixtureApi(); const user = await session(browser, api, `geometry-${width}-${theme}`, false, width, theme); const measurements: object[] = [];
      try {
        const cdp = await user.context.newCDPSession(user.page); let safeAreaEmulated = false;
        await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: 20, left: 0, bottom: 34, right: 0 } }); safeAreaEmulated = true;
        await user.page.goto("/join"); await expect(user.page.getByLabel("Tournament Code", { exact: true })).toBeVisible();
        expect(await user.page.locator("#join-main").evaluate(element => getComputedStyle(element).paddingBottom)).toBe("34px");
        await user.page.evaluate(() => { const event = new Event("beforeinstallprompt", { cancelable: true }); Object.assign(event, { prompt: async () => {}, userChoice: Promise.resolve({ outcome: "dismissed" }) }); window.dispatchEvent(event); });
        await expect(user.page.getByRole("complementary")).toHaveCount(0);
        await user.page.getByLabel("Tournament Code", { exact: true }).fill("AB-CD_E7");
        // Desktop Chromium cannot open an OS keyboard. Resize layout + visual viewport and dispatch resize while focused.
        await user.page.setViewportSize({ width, height: 500 });
        await user.page.evaluate(() => { if (visualViewport) { Object.defineProperty(visualViewport, "height", { configurable: true, get: () => 500 }); visualViewport.dispatchEvent(new Event("resize")); } });
        measurements.push({ step: "code", ...await tap(user.page, "Continue") });
        await expect(user.page.getByRole("heading", { name: api.primary.config.name })).toBeVisible();
        await user.page.getByRole("button", { name: /I don’t have a/ }).click(); await expect(user.page.getByRole("button", { name: /I don’t have a/ })).toHaveAttribute("aria-pressed", "true");
        await user.page.getByLabel("Player Name", { exact: true }).fill("Geometry Player"); await user.page.getByLabel("Your ELO rating", { exact: true }).fill("50");
        // Disable native range gate only to exercise app validation text while preserving the actual tap path.
        await user.page.locator("#join-participant-form").evaluate(form => (form as HTMLFormElement).noValidate = true);
        measurements.push({ step: "invalid-manual", ...await tap(user.page, "Continue") }); await expect(user.page.getByRole("alert")).toContainText("100 to 3500");
        await user.page.getByRole("alert").scrollIntoViewIfNeeded(); await expect(user.page.getByRole("alert")).toBeInViewport();
        await user.page.getByLabel("Your ELO rating", { exact: true }).fill("1650"); await user.page.getByLabel("Your ELO rating", { exact: true }).focus(); await expect(user.page.getByLabel("Your ELO rating", { exact: true })).toBeInViewport();
        expect(await user.page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
        if (width === 390) { await user.page.setViewportSize({ width, height: 844 }); await user.page.getByLabel("Your ELO rating", { exact: true }).blur(); await save(user.page, `mobile-no-account-${theme}`); await user.page.setViewportSize({ width, height: 500 }); }
        measurements.push({ step: "manual-continue", ...await tap(user.page, "Continue") }); await expect(user.page.getByRole("heading", { name: "Review your registration" })).toBeVisible();
        measurements.push({ step: "confirm", ...await tap(user.page, "Confirm registration") }); await expect(user.page.getByRole("heading", { name: "Registered", exact: true })).toBeVisible();
        expect(await user.page.evaluate(() => (window as any).__qaLastTap)).toContain("Confirm registration");
        expect(await user.page.evaluate(() => (window as any).__qaJoinBannerSeen ?? false)).toBe(false);
        expect(await user.page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
        await evidence(info, api, { width, theme, keyboard: "simulated 500px layout and visualViewport height plus resize; no physical OS keyboard", safeAreaEmulated, measurements, actualTouchscreenTaps: true });
      } finally { await user.context.close(); }
    });
  }
});
