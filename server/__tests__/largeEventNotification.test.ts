import { afterEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ getDb: vi.fn(), send: vi.fn().mockResolvedValue(undefined) }));
vi.mock("../db.js", () => ({ getDb: mocks.getDb }));
vi.mock("web-push", () => ({ default: { sendNotification: mocks.send } }));
import { sendOfficialCompletionPush } from "../pushRoutes";

const state = {
  format: "swiss_elim", status: "completed", elimPhase: "elimination", tournamentName: "Private notification fixture", swissRounds: 1, totalRounds: 2,
  players: [{ id: "leader", name: "Swiss Leader", username: "leader", elo: 2000, points: 2, wins: 2, draws: 0, losses: 0, buchholz: 0 }, { id: "winner", name: "Final Winner", username: "winner", elo: 1900, points: 1, wins: 1, draws: 0, losses: 0, buchholz: 0 }],
  rounds: [{ number: 1, status: "completed", games: [{ id: "s", round: 1, board: 1, whiteId: "leader", blackId: "winner", result: "1-0" }] }, { number: 2, status: "completed", games: [{ id: "f", round: 2, board: 1, whiteId: "leader", blackId: "winner", result: "½-½", advancingPlayerId: "winner", advancementReason: "Test playoff" }] }],
  officialResults: { status: "resolved", placements: [{ playerId: "winner", place: 1 }, { playerId: "leader", place: 2 }] },
};
afterEach(() => vi.unstubAllEnvs());

describe("Large Event captured notification payloads", () => {
  it("announces the resolved draw winner instead of the cumulative leader without sending live push", async () => {
    vi.stubEnv("VAPID_PUBLIC_KEY", "test-only-key");
    vi.stubEnv("VAPID_PRIVATE_KEY", "test-only-private-key");
    const rows = [{ id: "test-sub", chessUsername: "winner", endpoint: "https://example.invalid/test-subscription", p256dh: "test", auth: "test" }];
    const query = { from: () => query, where: async () => rows };
    mocks.getDb.mockResolvedValue({ select: () => query });
    await expect(sendOfficialCompletionPush("private-event", state)).resolves.toMatchObject({ sent: 1, failed: 0 });
    expect(mocks.send).toHaveBeenCalledOnce();
    const payload = JSON.parse(mocks.send.mock.calls[0][1]);
    expect(payload.title).toBe("You Won Private notification fixture!");
    expect(payload.body).toContain("Champion: Final Winner");
    expect(payload.officialResults).toEqual(state.officialResults);
  });
});
