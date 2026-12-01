import http from "node:http";
import express from "express";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { RawGame, TrustedAnalysisWorkspace } from "../shared/prepTypes";
import { createActiveScoutRequest, scoutRequestCacheKey } from "../shared/scoutRequest";

const runtime = vi.hoisted(() => ({ raw: [] as RawGame[], fetched: [] as { username: string; timeClasses: string[] }[] }));
vi.mock("../server/auth.js", () => ({ requireAuth: (req: { userId?: string }, _res: unknown, next: () => void) => { req.userId = "issue2-user"; next(); } }));
vi.mock("../server/authCore.js", () => ({ getTokenPayload: () => ({ sub: "issue2-user", isGuest: false }) }));
vi.mock("../server/db.js", async () => {
  const { users } = await import("../shared/schema.js");
  return { getDb: async () => ({ select: () => ({ from: (table: unknown) => ({ where: () => ({ limit: async () => table === users ? [{ isPro: true, isStaff: false, proExpiresAt: null }] : [] }) }) }) }) };
});
vi.mock("../server/services/chesscom.js", () => ({ fetchChesscom: async (username: string, opts: { timeClasses: string[] }) => { runtime.fetched.push({ username, timeClasses: opts.timeClasses }); return runtime.raw; } }));
import { createPrepRouter } from "../server/prepRoutes";
let server: http.Server;
let origin: string;
beforeAll(async () => {
  runtime.raw = [
    { sans: ["e4", "d5", "exd5", "Qxd5", "Nc3", "Qa5", "d4", "Nf6", "Nf3", "c6"], opponentWhite: false },
    { sans: ["d4", "d5", "c4", "e6", "Nc3", "Nf6", "Nf3", "Be7", "e3", "O-O"], opponentWhite: true },
  ].map(({ sans, opponentWhite }, index) => ({ provider: "chesscom", url: `https://www.chess.com/game/live/${700000 + index}`, rated: true, rules: "chess", timeClass: "blitz", endTime: Math.floor(Date.now() / 1000), white: { name: opponentWhite ? "issue2-recovery" : "player", rating: 1500, result: "win" }, black: { name: opponentWhite ? "player" : "issue2-recovery", rating: 1500, result: "resigned" }, result: "1-0", sans }));
  const app = express(); app.use(express.json()); app.use("/api/prep", createPrepRouter());
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", resolve); });
  const address = server.address(); if (!address || typeof address === "string") throw new Error("Missing test address");
  origin = `http://127.0.0.1:${address.port}`;
});
afterAll(async () => { await new Promise<void>(resolve => server.close(() => resolve())); });
async function resolve(body: unknown) {
  const response = await fetch(`${origin}/api/prep/analysis/resolve`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { status: response.status, body: await response.json() as { ok: boolean; workspace?: TrustedAnalysisWorkspace; error?: string } };
}
const reportCacheKey = scoutRequestCacheKey(createActiveScoutRequest({ platform: "chesscom", displayUsername: "issue2-recovery", format: "blitz" }));

describe("issue 2 actual analysis API", () => {
  it("accepts the subject contract instead of requiring legacy gameId, rebuilding an evicted bridge and replaying exact FEN", async () => {
    const result = await resolve({ subject: { kind: "report-position", reportCacheKey, canonicalUciPath: ["e2e4", "d7d5"], playerColor: "white", orientation: "black", reportRecovery: { provider: "chesscom", username: "issue2-recovery", format: "blitz" } } });
    expect(result.status).toBe(200);
    expect(result.body.workspace?.position).toMatchObject({ fen: "rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2", sideToMove: "white", playerColor: "white", orientation: "black" });
    expect(runtime.fetched).toEqual([{ username: "issue2-recovery", timeClasses: ["blitz"] }]);
  });
  it("resolves d4 for a Black player from the remembered server-verified report", async () => {
    const result = await resolve({ subject: { kind: "report-position", reportCacheKey, canonicalUciPath: ["d2d4"], playerColor: "black", orientation: "white" } });
    expect(result.status).toBe(200);
    expect(result.body.workspace?.position.fen).toBe("rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1");
    expect(result.body.workspace?.position.sideToMove).toBe("black");
    expect(runtime.fetched).toHaveLength(1);
  });
  it("rejects arbitrary FEN and still rejects a legal path not present in the report", async () => {
    const subject = { kind: "report-position", reportCacheKey, canonicalUciPath: ["a2a3"] };
    expect((await resolve({ subject: { ...subject, fen: "client-fen" } })).status).toBe(400);
    const unavailable = await resolve({ subject });
    expect(unavailable.status).toBe(422);
    expect(unavailable.body.error).toBe("position_not_in_report");
  });
  it("does not recover a different report scope from a substituted recovery context", async () => {
    const missingKey = reportCacheKey.replace("issue2-recovery", "other-report");
    const result = await resolve({ subject: { kind: "report-position", reportCacheKey: missingKey, canonicalUciPath: ["d2d4"], reportRecovery: { provider: "chesscom", username: "issue2-recovery", format: "blitz" } } });
    expect(result.status).toBe(404);
    expect(runtime.fetched).toHaveLength(1);
  });
});
