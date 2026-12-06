import type { Server } from "node:http";
import type { Request } from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { tournamentState, userTournaments, clubEvents, clubFeed } from "../../shared/schema";
import { getQualificationPreview, publishLargeEventBracket } from "../../client/src/lib/largeEvent";
import type { DirectorState } from "../../client/src/lib/directorState";
import type { Player } from "../../client/src/lib/tournamentData";

const mocks = vi.hoisted(() => ({ getDb: vi.fn(), sendPush: vi.fn().mockResolvedValue({ sent: 1, failed: 0 }), materialize: vi.fn().mockResolvedValue({}) }));
vi.mock("../db.js", () => ({ getDb: mocks.getDb }));
vi.mock("../authCore.js", async (original) => ({ ...await original<typeof import("../authCore.js")>(), getTokenPayload: (request: Request) => request.header("x-test-user-id") ? { sub: request.header("x-test-user-id") } : null }));
vi.mock("../pushRoutes.js", async (original) => ({ ...await original<typeof import("../pushRoutes.js")>(), sendOfficialCompletionPush: mocks.sendPush }));
vi.mock("../clubTournamentLeaderboard.js", async (original) => ({ ...await original<typeof import("../clubTournamentLeaderboard.js")>(), materializeClubTournamentScores: mocks.materialize }));

function qualification(): DirectorState {
  const players = Array.from({ length: 4 }, (_, index) => ({ id: `p${index + 1}`, name: `Player ${index + 1}`, username: `p${index + 1}`, elo: 2000 - index * 100, country: "US", points: 0, wins: 0, draws: 0, losses: 0, buchholz: 0, colorHistory: [] } as Player));
  return { tournamentId: "private-http-fixture", tournamentName: "Private HTTP fixture", players, rounds: [{ number: 1, status: "completed", games: [{ id: "s1", round: 1, board: 1, whiteId: "p1", blackId: "p4", result: "1-0" }, { id: "s2", round: 1, board: 2, whiteId: "p2", blackId: "p3", result: "1-0" }] }], currentRound: 1, totalRounds: 1, swissRounds: 1, format: "swiss_elim", elimPhase: "cutoff", status: "in_progress", resultHistory: [] } as unknown as DirectorState;
}
function bracket(): DirectorState {
  const state = qualification();
  const transition = publishLargeEventBracket(state, getQualificationPreview(state, 4), new Date("2026-12-06T12:00:00Z"));
  if (!transition.applied) throw new Error(transition.reason);
  return transition.state;
}
function final(): DirectorState {
  const state = bracket();
  return { ...state, currentRound: 3, rounds: [...state.rounds.slice(0, 1), { ...state.rounds[1], status: "completed", games: state.rounds[1].games.map((game) => ({ ...game, result: "1-0" as const })) }, { number: 3, status: "in_progress", games: [{ id: "f", round: 3, board: 1, whiteId: "p1", blackId: "p2", result: "0-1", bracketSlot: 0, sourceGameIds: ["r2b1", "r2b2"] }, { id: "t", round: 3, board: 99, whiteId: "p4", blackId: "p3", result: "0-1", bracketSlot: 1, isThirdPlace: true, sourceGameIds: ["r2b1", "r2b2"] }] }] };
}

function fakeDb(state: DirectorState, initialRevision = 7) {
  let row = { tournamentId: state.tournamentId, stateJson: JSON.stringify(state), revision: initialRevision, updatedAt: new Date("2026-12-06T12:00:00Z") };
  const cards: unknown[] = [];
  const writes: unknown[] = [];
  const builder = (result: unknown) => {
    const query = { where: () => query, limit: async () => result, then: (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve) };
    return query;
  };
  const db = {
    select: vi.fn(() => ({ from: (table: unknown) => builder(table === tournamentState ? [row] : table === userTournaments ? [{ userId: "owner", format: "swiss_elim" }] : table === clubEvents ? [{ clubId: "private-club" }] : []) })),
    update: vi.fn((table: unknown) => ({ set: (data: Record<string, unknown>) => ({ where: async () => { writes.push({ table, data }); if (table === tournamentState) row = { ...row, ...data }; return [{ affectedRows: 1 }]; } }) })),
    insert: vi.fn((table: unknown) => ({ values: (data: unknown) => { if (table === clubFeed) cards.push(data); return { onDuplicateKeyUpdate: async () => [{ affectedRows: 1 }], then: (resolve: (value: unknown) => unknown) => Promise.resolve([{ affectedRows: 1 }]).then(resolve) }; } })),
    execute: vi.fn().mockResolvedValue([]),
    transaction: vi.fn(async (callback: (tx: unknown) => Promise<unknown>) => callback(db)),
  };
  mocks.getDb.mockResolvedValue(db);
  return { db, cards, writes, row: () => row };
}

describe("Large Event actual HTTP commit routes (isolated services)", () => {
  let server: Server;
  let base: string;
  beforeAll(async () => {
    fakeDb(qualification());
    const { createApp } = await import("../index.js");
    const app = createApp();
    await new Promise<void>((resolve) => { server = app.listen(0, "127.0.0.1", resolve); });
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("No local test listener");
    base = `http://127.0.0.1:${address.port}`;
  }, 30000);
  afterAll(async () => { if (server) await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); });
  beforeEach(() => { vi.clearAllMocks(); });
  const call = (path: string, method: string, body: unknown, actor = "owner") => fetch(`${base}/api/tournament/private-http-fixture/${path}`, { method, headers: { "Content-Type": "application/json", "x-test-user-id": actor }, body: JSON.stringify(body) });

  it("commits the reviewed field once and returns original committed IDs after dropped-response retry", async () => {
    const db = fakeDb(qualification());
    const state = bracket();
    const first = await call("state", "PUT", { state, baseRevision: 7 });
    expect(first.status).toBe(200);
    const firstBody = await first.json();
    expect(firstBody).toMatchObject({ revision: 8, committedCount: 4, playerIds: state.bracketPublication!.playerIds });
    state.bracketPublication!.publishedAt = "2026-12-06T12:10:00Z";
    const retry = await call("state", "PUT", { state, baseRevision: 7 });
    expect(retry.status).toBe(200);
    expect(await retry.json()).toMatchObject({ revision: 8, alreadyPublished: true, state: firstBody.state });
    expect(db.writes).toHaveLength(1);
    state.rounds[1].games[0].result = "0-1";
    expect((await call("state", "PUT", { state, baseRevision: 7 })).status).toBe(409);
  });

  it("rejects unauthorized publication and completion without writes", async () => {
    const db = fakeDb(qualification());
    expect((await call("state", "PUT", { state: bracket(), baseRevision: 7 }, "intruder")).status).toBe(403);
    expect((await call("end", "POST", { state: final(), baseRevision: 7 }, "intruder")).status).toBe(403);
    expect(db.writes).toHaveLength(0);
  });

  it("commits an upset/consolation result once and captures exactly one official announcement after retry", async () => {
    const state = final();
    const db = fakeDb(state);
    const first = await call("end", "POST", { state, baseRevision: 7 });
    expect(first.status).toBe(200);
    const body = await first.json();
    expect(body.officialResults.placements).toEqual([{ playerId: "p2", place: 1 }, { playerId: "p1", place: 2 }, { playerId: "p3", place: 3 }, { playerId: "p4", place: 4 }]);
    const retry = await call("end", "POST", { state, baseRevision: 7 });
    expect(retry.status).toBe(200);
    expect(await retry.json()).toMatchObject({ alreadyCompleted: true, revision: 8, state: body.state });
    expect(mocks.sendPush).toHaveBeenCalledOnce();
    expect(mocks.materialize).toHaveBeenCalledTimes(2);
    expect(db.cards).toHaveLength(1);
    const card = db.cards[0] as { payload: string; actorName: string };
    expect(card.actorName).toBe("Player 2");
    expect(JSON.parse(card.payload).tournamentPodium.map((entry: { playerId: string }) => entry.playerId)).toEqual(["p2", "p1", "p3"]);
  });

  it("retains normal Swiss completion without introducing a required revision", async () => {
    const state = { ...qualification(), format: "swiss" as const, elimPhase: undefined };
    fakeDb(state);
    const response = await call("end", "POST", { state });
    expect(response.status).toBe(200);
    expect((await response.json()).state.status).toBe("completed");
    expect(mocks.sendPush).not.toHaveBeenCalled();
  });

  it("blocks stale completion and unresolved final without announcing", async () => {
    const state = final();
    fakeDb(state);
    expect((await call("end", "POST", { state, baseRevision: 6 })).status).toBe(409);
    state.rounds[2].games[0].result = "½-½";
    fakeDb(state);
    const pending = await call("end", "POST", { state, baseRevision: 7 });
    expect(pending.status).toBe(409);
    expect((await pending.json()).error).toBe("results_pending");
    expect(mocks.sendPush).not.toHaveBeenCalled();
  });
});

// The shared lifecycle remains compatible: ordinary Swiss callers historically
// omit baseRevision when posting final completion.
