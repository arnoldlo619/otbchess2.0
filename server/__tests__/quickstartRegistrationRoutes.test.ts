import type { Server } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { tournamentPlayers, tournamentState, userTournaments } from "../../shared/schema";
import { signToken } from "../authCore";
import { tournamentMemoryDb } from "./tournamentMemoryDb";
import { configForCreation, initialTournamentDocument } from "../tournamentConfig";
import type { TournamentConfig } from "../../client/src/lib/tournamentRegistry";

const mocks = vi.hoisted(() => ({ getDb: vi.fn() }));
vi.mock("../db.js", () => ({ getDb: mocks.getDb }));
vi.mock("../sentry.js", () => ({}));

let fixture: ReturnType<typeof tournamentMemoryDb>;
const eventId = "private-quickstart-test";
function config(patch: Partial<TournamentConfig> = {}): TournamentConfig {
  return { ...configForCreation({ tournamentId: eventId, name: "Private Quick setup", inviteCode: "AB-CD_E7" }, "AB-CD_E7"), ...patch };
}
function seed(patch: Partial<TournamentConfig> = {}, statePatch: Record<string, unknown> = {}) {
  const saved = config(patch);
  fixture.rows(userTournaments).push({ id: "registry-1", userId: "guest-host", tournamentId: saved.id, name: saved.name, venue: saved.venue, date: saved.date, format: saved.format, rounds: saved.rounds, maxPlayers: saved.maxPlayers, inviteCode: saved.inviteCode, customSlug: null, status: "registration", createdAt: new Date() });
  fixture.rows(tournamentState).push({ tournamentId: saved.id, revision: 0, stateJson: JSON.stringify({ ...initialTournamentDocument(saved), ...statePatch }), updatedAt: new Date() });
  return saved;
}
function player(id = "p1", patch: Record<string, unknown> = {}) {
  return { id, username: `manual-${id}`, name: "Sam Taylor", elo: 1500, manualPairingRating: 1500, pairingRating: 1500, ratingSource: "manual", ...patch };
}
function savedState() { return JSON.parse(String(fixture.rows(tournamentState)[0].stateJson)); }
function writeState(value: Record<string, unknown>) { fixture.rows(tournamentState)[0].stateJson = JSON.stringify(value); }

describe("Quickstart and participant actual HTTP behavior (isolated mock database)", () => {
  let server: Server;
  let base: string;
  let hostToken: string;
  beforeAll(async () => {
    const localFetch = globalThis.fetch;
    vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      return url.startsWith("http://127.0.0.1:") ? localFetch(input, init) : Promise.resolve(new Response("{}", { status: 404 }));
    });
    process.env.JWT_SECRET = "isolated-test-only-quickstart-secret";
    hostToken = signToken("guest-host", false, true);
    const { createApp } = await import("../index.js");
    const app = createApp();
    await new Promise<void>((resolve) => { server = app.listen(0, "127.0.0.1", resolve); });
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("No local test listener");
    base = `http://127.0.0.1:${address.port}`;
  }, 30000);
  afterAll(async () => { vi.unstubAllGlobals(); if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); });
  beforeEach(() => { vi.clearAllMocks(); fixture = tournamentMemoryDb(); mocks.getDb.mockResolvedValue(fixture.db); });
  const post = (path: string, body: unknown, token?: string) => fetch(`${base}${path}`, { method: "POST", headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
  const create = (saved: TournamentConfig, token = hostToken) => post("/api/auth/user/tournaments", { tournamentId: saved.id, name: saved.name, inviteCode: saved.inviteCode, config: saved }, token);
  const register = (candidate = player(), registrationKey = String(candidate.id)) => post(`/api/tournament/${eventId}/players`, { player: candidate, registrationKey });

  it("requires authentication before DB access but accepts an existing guest JWT", async () => {
    const body = { tournamentId: eventId, name: "Private fixture" };
    expect((await post("/api/auth/user/tournaments", body)).status).toBe(401);
    expect(mocks.getDb).not.toHaveBeenCalled();
    expect((await post("/api/auth/user/tournaments", body, hostToken)).status).toBe(200);
  });

  it("persists reviewed clock/rating/full config and recovers same invite after concurrent creation/lost response", async () => {
    const saved = config({ entryMode: "quickstart", format: "doubleswiss", timeBase: 3, timeIncrement: 2, timePreset: "3+2", ratingSystem: "lichess", ratingType: "blitz", rounds: 7, maxPlayers: 24, directorCode: "PRIVATE-LOCAL", ownerId: 999 });
    const responses = await Promise.all([create(saved), create(saved)]);
    expect(responses.map((response) => response.status)).toEqual([200, 200]);
    const bodies = await Promise.all(responses.map((response) => response.json()));
    expect(bodies.map((body) => body.alreadyCreated).sort()).toEqual([false, true]);
    expect(fixture.rows(userTournaments)).toHaveLength(1);
    expect(fixture.rows(tournamentState)).toHaveLength(1);
    const retry = await create({ ...saved, name: "Changed retry", inviteCode: "WRONG_CODE", maxPlayers: 500 });
    const retryBody = await retry.json();
    expect(retryBody).toMatchObject({ tournamentId: eventId, inviteCode: "AB-CD_E7", alreadyCreated: true, revision: 0, config: { name: saved.name, timeBase: 3, timeIncrement: 2, rounds: 7, maxPlayers: 24, ratingSystem: "lichess", directorCode: "", ownerId: null } });
    expect(savedState().config.directorCode).toBe("");
    expect(savedState().config.entryMode).toBe("quickstart");
    const resolve = await fetch(`${base}/api/auth/join/resolve/AB-CD_E7`);
    expect(resolve.headers.get("cache-control")).toContain("no-store");
    expect(await resolve.json()).toMatchObject({ tournamentId: eventId, entryMode: "quickstart", format: "doubleswiss", timeBase: 3, timeIncrement: 2, count: 0, status: "registration", registrationPolicy: { providers: ["lichess"], ratingType: "blitz", allowManualRating: true, allowUnrated: false } });
    expect(fixture.lockLog[0]).toContain("tournament_state");
    expect(fixture.lockLog[1]).toContain("user_tournaments");
  });

  it("never resets existing history, revision, status or players during create retries", async () => {
    const saved = seed();
    const state = { ...savedState(), status: "completed", currentRound: 5, players: [player()], rounds: [{ number: 5, games: [{ result: "1-0" }] }], resultHistory: [{ id: "original" }] };
    writeState(state);
    fixture.rows(tournamentState)[0].revision = 19;
    const response = await create(saved);
    expect(await response.json()).toMatchObject({ revision: 19, alreadyCreated: true, state });
    expect(savedState()).toEqual(state);
  });

  it("rolls back forbidden missing-state initialization and rejects oversized or mismatched config", async () => {
    fixture.rows(userTournaments).push({ id: "existing", userId: "someone-else", tournamentId: eventId, name: "Existing" });
    expect((await create(config())).status).toBe(403);
    expect(fixture.rows(tournamentState)).toHaveLength(0);
    expect(fixture.rows(userTournaments)).toHaveLength(1);
    expect((await create(config({ maxPlayers: 10001 }))).status).toBe(400);
    expect((await post("/api/auth/user/tournaments", { tournamentId: eventId, name: "bad", config: config({ id: "different" }) }, hostToken)).status).toBe(400);
  });

  it("initializes only a missing legacy state and resolves saved legacy clock/rating/status without a client cache", async () => {
    seed();
    const state = { ...savedState(), config: undefined, timeBase: 15, timeIncrement: 10, ratingSystem: "fide", ratingType: "blitz", status: "paused" };
    writeState(state);
    const resolution = await fetch(`${base}/api/auth/join/resolve/ab-cd_e7`);
    expect(await resolution.json()).toMatchObject({ timeBase: 15, timeIncrement: 10, ratingSystem: "fide", status: "paused", registrationPolicy: { providers: [], allowManualRating: true, allowUnrated: false } });
    fixture.rows(tournamentState).splice(0);
    const response = await create(config());
    expect((await response.json()).state.players).toEqual([]);
    expect(fixture.rows(userTournaments)).toHaveLength(1);
  });

  it("deduplicates double taps and lost acknowledgments before closed/full and preserves original saved history/check-in", async () => {
    seed({ maxPlayers: 1 });
    const responses = await Promise.all([register(), register()]);
    const bodies = await Promise.all(responses.map((response) => response.json()));
    expect(bodies.map((body) => body.alreadyRegistered).sort()).toEqual([false, true]);
    expect(fixture.rows(tournamentPlayers)).toHaveLength(1);
    expect(savedState().players).toHaveLength(1);
    expect(bodies[0]).toMatchObject({ registrationStatus: "registered", count: 1, nextAction: "waiting_for_pairings" });
    const state = savedState();
    const original = { ...state.players[0], registrationStatus: "checked_in", checkedIn: true, points: 3, withdrawn: true };
    writeState({ ...state, status: "in_progress", currentRound: 1, players: [original], rounds: [{ number: 1, games: [{ whiteId: original.id, blackId: "other" }] }] });
    const retry = await register(player("p1", { name: "Overwrite attempt", elo: 3000, points: 99 }));
    expect(await retry.json()).toMatchObject({ player: original, alreadyRegistered: true, registrationStatus: "checked_in", count: 1, nextAction: "view_my_board" });
    expect(fixture.rows(tournamentPlayers)).toHaveLength(1);
    expect(savedState().players[0]).toEqual(original);
  });

  it("allows separate same-name manual participants and preserves provider-aware online identities", async () => {
    seed({ ratingSystem: "unrated" });
    const first = await (await register(player("one"), "first-person")).json();
    const second = await (await register(player("two"), "second-person")).json();
    expect(first.player.username).not.toBe(second.player.username);
    expect(first.player.name).toBe(second.player.name);
    expect(first.player).toMatchObject({ elo: 1200, pairingRating: 1200, ratingSource: "default" });
    expect(fixture.rows(tournamentPlayers)).toHaveLength(2);
    fixture = tournamentMemoryDb(); mocks.getDb.mockResolvedValue(fixture.db);
    seed();
    const online = player("online", { username: "SameHandle", platform: "chesscom", ratingSource: "rapid" });
    const one = await (await register(online, "online-key")).json();
    const retry = await (await register({ ...online, id: "different-id", username: "samehandle", name: "Changed" }, "different-key")).json();
    expect(retry.player).toEqual(one.player);
    expect(retry.alreadyRegistered).toBe(true);
    // When source policy later changes, the same handle at another provider is another person.
    writeState({ ...savedState(), ratingSystem: "lichess" });
    expect((await register({ ...online, id: "lichess-id", platform: "lichess" }, "lichess-key")).status).toBe(200);
    expect(fixture.rows(tournamentPlayers)).toHaveLength(2);
    expect(new Set(fixture.rows(tournamentPlayers).map((row) => row.username)).size).toBe(2);
  });

  it.each(["swiss", "swiss_elim", "quads"] as const)("atomically admits one final-seat claimant and exposes consistent %s director/live rosters", async (format) => {
    seed({ format, maxPlayers: 1, ...(format === "swiss_elim" ? { swissRounds: 5, elimCutoff: 8 } : {}) });
    const responses = await Promise.all([register(player("first")), register(player("second"))]);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 409]);
    const failed = responses.find((response) => response.status === 409)!;
    expect((await failed.json()).error).toBe("registration_full");
    expect(fixture.rows(tournamentPlayers)).toHaveLength(1);
    const live = await (await fetch(`${base}/api/tournament/${eventId}/live-state`)).json();
    const director = await (await fetch(`${base}/api/tournament/${eventId}/players`)).json();
    expect(live.players).toEqual(savedState().players);
    expect(director.players).toEqual(live.players);
    expect(director.count).toBe(1);
  });

  it("rejects unknown/closed events, disallowed providers, unrestricted unrated fallback and invalid keys", async () => {
    expect((await register()).status).toBe(404);
    expect(fixture.rows(tournamentPlayers)).toHaveLength(0);
    expect(fixture.rows(tournamentState)).toHaveLength(0);
    seed({ ratingSystem: "fide" });
    expect((await register(player("online", { username: "account", platform: "chesscom", ratingSource: "rapid" }))).status).toBe(400);
    expect((await register(player("unrated", { elo: 0, manualPairingRating: 0, pairingRating: 0 }))).status).toBe(400);
    expect((await register(player(), "invalid key")).status).toBe(400);
    writeState({ ...savedState(), status: "completed" });
    expect((await register()).status).toBe(409);
    expect(fixture.rows(tournamentPlayers)).toHaveLength(0);
  });

  it("merges legacy registration-only rows into live-state without overwriting points or history", async () => {
    seed();
    const original = { ...player("historical"), platform: "chesscom", username: "history", ratingSource: "rapid", points: 4 };
    writeState({ ...savedState(), players: [original] });
    fixture.rows(tournamentPlayers).push({ id: "old-row", tournamentId: eventId, username: "history", playerJson: JSON.stringify({ ...original, points: 0 }), joinedAt: new Date() }, { id: "new-row", tournamentId: eventId, username: "newcomer", playerJson: JSON.stringify(player("newcomer")), joinedAt: new Date() });
    const live = await (await fetch(`${base}/api/tournament/${eventId}/live-state`)).json();
    expect(live.players).toHaveLength(2);
    expect(live.players[0]).toEqual(original);
  });

  it("serializes start with registration and preserves entries committed before closure", async () => {
    seed();
    const original = await (await register(player("original"))).json();
    const stalePlayers = [original.player];
    const committed = await (await register(player("before-start"))).json();
    const [started, raced] = await Promise.all([
      post(`/api/tournament/${eventId}/start`, { round: 1, games: [], players: stalePlayers }, hostToken),
      register(player("raced")),
    ]);
    expect(started.status).toBe(200);
    expect([200, 409]).toContain(raced.status);
    const roster = savedState().players;
    expect(roster.map((entry: { id: string }) => entry.id)).toContain(committed.player.id);
    expect(roster).toHaveLength(raced.status === 200 ? 3 : 2);
    expect(fixture.rows(tournamentPlayers)).toHaveLength(roster.length);
    expect(savedState().status).toBe("in_progress");
    expect(fixture.rows(userTournaments)[0].status).toBe("in_progress");
    expect((await register(player("after-start"))).status).toBe(409);
  });

  const remove = (username: string, query = "", token = hostToken) => fetch(`${base}/api/tournament/${eventId}/players/${username}${query}`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } });
  it("deletes old and hashed identity rows without resurrection and protects another provider's same handle", async () => {
    seed();
    const first = await (await register(player("c", { username: "same", platform: "chesscom", ratingSource: "rapid" }))).json();
    writeState({ ...savedState(), ratingSystem: "lichess" });
    await register(player("l", { username: "same", platform: "lichess", ratingSource: "rapid" }));
    expect((await remove("same")).status).toBe(400);
    expect((await remove("same", `?playerId=${first.player.id}`, signToken("intruder"))).status).toBe(403);
    expect((await remove("same", `?playerId=${first.player.id}`)).status).toBe(200);
    expect(fixture.rows(tournamentPlayers)).toHaveLength(1);
    expect(savedState().players).toHaveLength(1);
    expect(savedState().players[0].platform).toBe("lichess");
    fixture.rows(tournamentPlayers)[0].username = "same";
    expect((await remove("same", "?platform=lichess")).status).toBe(200);
    expect(fixture.rows(tournamentPlayers)).toHaveLength(0);
    expect((await (await fetch(`${base}/api/tournament/${eventId}/live-state`)).json()).players).toEqual([]);
  });

  it("withdraws a removed recorded player instead of destroying tournament history", async () => {
    seed();
    const result = await (await register()).json();
    writeState({ ...savedState(), rounds: [{ number: 1, games: [{ whiteId: result.player.id, blackId: "other", result: "1-0" }] }], resultHistory: [{ id: "keep" }] });
    expect(await (await remove(result.player.username)).json()).toMatchObject({ removed: true, withdrawn: true });
    expect(savedState().players[0]).toMatchObject({ id: result.player.id, withdrawn: true });
    expect(savedState().rounds[0].games[0].result).toBe("1-0");
    expect(savedState().resultHistory).toEqual([{ id: "keep" }]);
    expect(fixture.rows(tournamentPlayers)).toHaveLength(0);
  });
});
