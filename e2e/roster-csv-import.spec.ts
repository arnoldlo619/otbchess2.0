import { expect, test } from "@playwright/test";
import fs from "node:fs";
import type { DirectorState } from "../client/src/lib/directorState";
import type { Player } from "../client/src/lib/tournamentData";
import type { TournamentConfig } from "../client/src/lib/tournamentRegistry";

// All APIs and SSE are private in-memory fixtures; no database/provider writes.
const evidenceDir = "/home/ubuntu/roster-csv-import-qa";
const config: TournamentConfig = {
  id: "private-csv-import-fixture", name: "Roster Import — Private QA", inviteCode: "QA-CSV",
  directorCode: "PRIVATE-LOCAL-ONLY", venue: "Private fixture", date: "2026-12-29", description: "CSV test",
  format: "swiss", rounds: 5, maxPlayers: 64, timeBase: 10, timeIncrement: 5, timePreset: "10+5",
  ratingSystem: "chess.com", ratingType: "rapid", createdAt: "2026-12-29T00:00:00.000Z",
};
const existing: Player = {
  id: "qa-existing", name: "Existing Player", username: "qa-existing", elo: 1800,
  platform: "chesscom", country: "US", points: 0, wins: 0, draws: 0, losses: 0, buchholz: 0, colorHistory: [],
};

for (const scenario of [
  { width: 1440, theme: "light", method: "file", ratingType: "rapid" },
  { width: 390, theme: "dark", method: "paste", ratingType: "blitz" },
] as const) {
  test(`CSV roster ${scenario.width}px ${scenario.method} ${scenario.ratingType}`, async ({ browser }) => {
    test.setTimeout(60_000);
    fs.mkdirSync(evidenceDir, { recursive: true });
    const tournamentConfig = { ...config, ratingType: scenario.ratingType };
    let state: DirectorState = {
      tournamentId: config.id, tournamentName: config.name, format: "swiss", totalRounds: 5,
      players: [structuredClone(existing)], currentRound: 0, status: "registration", roundMinutes: 25,
      config: { ...tournamentConfig, directorCode: "" }, timeBase: 10, timeIncrement: 5,
      timePreset: "10+5", ratingSystem: "chess.com", ratingType: scenario.ratingType, maxPlayers: 64, rounds: [],
    };
    let revision = 1;
    const lookups = new Map<string, number>();
    const errors: { message: string; stack?: string }[] = [];
    const unexpectedWrites: string[] = [];
    const context = await browser.newContext({
      baseURL: process.env.PLAYWRIGHT_BASE_URL ?? "http://127.0.0.1:3000",
      viewport: { width: scenario.width, height: scenario.width === 390 ? 844 : 1000 },
      hasTouch: scenario.width === 390, reducedMotion: "reduce", serviceWorkers: "block",
    });
    await context.route("**/api/**", async route => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      const method = request.method();
      const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
      if (path === "/api/auth/me") return json({ error: "private_fixture" }, 401);
      if (["/api/client-errors", "/api/operational-metrics", "/api/send"].includes(path)) return json({ ok: true });
      if (path.startsWith("/api/chess/player/qa-csv-")) {
        const username = path.split("/").pop()!;
        // Existing roster avatar loading uses the unversioned profile URL.
        // Count only the canonical versioned rating requests made by import.
        if (new URL(request.url()).searchParams.get("v") !== "player-v2") return json({ username });
        const count = (lookups.get(username) ?? 0) + 1;
        lookups.set(username, count);
        await new Promise(resolve => setTimeout(resolve, 120));
        if (username === "qa-csv-15" && count === 1) return json({ error: "not found" }, 404);
        const index = Number(username.replace("qa-csv-", ""));
        return json({ username, name: "Provider name must not replace CSV name", country: "https://api.chess.com/pub/country/us",
          stats: { chess_rapid: { last: { rating: 1300 + index } }, chess_blitz: { last: { rating: 1700 + index } } } });
      }
      if (path === `/api/tournament/${config.id}/state`) {
        if (method === "GET") return json({ state, revision, updatedAt: config.createdAt });
        if (method === "PUT") {
          const body = request.postDataJSON() as { state: DirectorState };
          // Accept only roster changes, preserving all tournament lifecycle and pairing fields.
          expect(body.state).toEqual({ ...state, players: body.state.players });
          expect(body.state.players.every(player => player.username === "qa-existing" || /^qa-csv-\d+$/.test(player.username))).toBe(true);
          state = body.state;
          return json({ ok: true, state, revision: ++revision });
        }
      }
      if (method !== "GET") {
        unexpectedWrites.push(`${method} ${path}`);
        return json({ error: "unexpected_private_fixture_write" }, 501);
      }
      if (path.endsWith("/players")) return json({ players: state.players });
      if (path.endsWith("/live-state")) return json({ ...state, revision });
      if (path.endsWith("/meta")) return json({ ...tournamentConfig, tournamentName: config.name });
      if (path.endsWith("/timer")) return json({ status: "idle" });
      if (path.endsWith("/public")) return json({ isPublic: false });
      return json({ tournaments: [], clubs: [], items: [], players: [] });
    });
    await context.addInitScript(({ config, state, theme }) => {
      localStorage.setItem("theme", theme);
      localStorage.setItem("otb-tournament-registry-v1", JSON.stringify([config]));
      localStorage.setItem("otb-director-sessions-v1", JSON.stringify([{ tournamentId: config.id, grantedAt: new Date().toISOString() }]));
      localStorage.setItem(`otb-director-state-v3-${config.id}`, JSON.stringify({ schemaVersion: 3, savedAt: new Date().toISOString(), state, serverRevision: 1, pendingServerSave: false }));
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
    }, { config: tournamentConfig, state, theme: scenario.theme });
    const page = await context.newPage();
    page.on("pageerror", error => errors.push({ message: error.message, stack: error.stack }));
    try {
      await page.goto(`/tournament/${config.id}/manage`);
      await page.getByRole("button", { name: /^Players(?: \d+)?$/ }).filter({ visible: true }).click();
      await page.getByRole("button", { name: "Open manual, Lichess, and CSV player options", exact: true }).click();
      await page.getByRole("button", { name: "Import CSV", exact: true }).click();
      const csv = "name,username\nExisting Updated,qa-existing\n" + Array.from({ length: 16 }, (_, i) => `CSV Player ${i},qa-csv-${i}`).join("\n");
      if (scenario.method === "file") await page.getByLabel("Upload CSV file").setInputFiles({ name: "roster.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
      else await page.getByLabel("Paste CSV data").fill(csv);
      await expect(page.getByRole("button", { name: "Add 16 + Update 1 players", exact: true })).toBeVisible();
      expect(lookups.size).toBe(0);
      for (const control of [page.getByRole("button", { name: "Add 16 + Update 1 players", exact: true }), page.getByRole("button", { name: "Close player import", exact: true })]) {
        const box = (await control.boundingBox())!;
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.y + box.height).toBeLessThanOrEqual(page.viewportSize()!.height);
      }
      await page.screenshot({ path: `${evidenceDir}/preview-${scenario.width}.png` });
      await page.getByRole("button", { name: "Add 16 + Update 1 players", exact: true }).click();
      await expect(page.getByLabel("Paste CSV data")).toBeDisabled();
      await expect(page.getByRole("button", { name: "Close player import", exact: true })).toBeDisabled();
      await expect(page.getByText("Player not found on chess.com", { exact: true })).toBeVisible();
      await expect.poll(() => state.players.length).toBe(16);
      await expect(page.getByLabel("Paste CSV data")).toHaveValue("name,username,elo\nCSV Player 15,qa-csv-15,");
      await page.getByRole("button", { name: "Add 1 player to Tournament", exact: true }).click();
      await expect.poll(() => state.players.length).toBe(17);
      await expect(page.getByLabel("Paste CSV data")).toHaveValue("");
      for (let i = 0; i < 16; i++) {
        expect(lookups.get(`qa-csv-${i}`)).toBe(i === 15 ? 2 : 1);
        expect(state.players.find(player => player.username === `qa-csv-${i}`)).toMatchObject({
          name: `CSV Player ${i}`, elo: (scenario.ratingType === "rapid" ? 1300 : 1700) + i,
          platform: "chesscom", rapidElo: 1300 + i, blitzElo: 1700 + i,
        });
      }
      expect(state.players.find(player => player.id === existing.id)).toMatchObject({ name: "Existing Updated", elo: 1800 });
      expect(new Set(state.players.map(player => player.username)).size).toBe(17);
      await page.getByRole("button", { name: /^Done \(/ }).click();
      await page.reload();
      await page.getByRole("button", { name: /^Players(?: \d+)?$/ }).filter({ visible: true }).click();
      await expect(page.locator("header[data-director-player-roster-header]").getByText("17/17", { exact: true })).toBeVisible();
      await page.screenshot({ path: `${evidenceDir}/roster-${scenario.width}.png` });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      expect(errors.filter(error => !(error.message === "WebSocket closed without opened." && error.stack?.includes("/@vite/client:")))).toEqual([]);
      expect(unexpectedWrites).toEqual([]);
    } finally {
      fs.writeFileSync(`${evidenceDir}/evidence-${scenario.width}.json`, JSON.stringify({ lookups: Object.fromEntries(lookups), playerCount: state.players.length, errors, unexpectedWrites }, null, 2) + "\n");
      await context.close();
    }
  });
}
