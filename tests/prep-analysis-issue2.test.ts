import { describe, expect, it } from "vitest";
import { Chess } from "chess.js";
import { analysisResolveRequestSchema, resolveAnalysisWorkspace } from "../server/prep/analysisResolver";
import { buildCachedPrepAnalysisReport } from "../server/prep/buildReport";
import { createActiveScoutRequest, scoutRequestCacheKey } from "../shared/scoutRequest";
import { analysisReportRequest } from "../shared/prepAnalysisRouting";
import { buildPositionAnalysisUrl } from "../client/src/lib/analyzeAction";
import { buildPrepExplorerReturnUrl, readPrepExplorerState, safePrepReturnUrl } from "../client/src/lib/prepExplorerState";
import type { AnalysisLaunchSubject, PrepExplorerState, Provider, RawGame } from "../shared/prepTypes";

export function issue2Fixture(provider: Provider = "chesscom") {
  const request = createActiveScoutRequest({ platform: provider, displayUsername: "humblelowkey", format: "blitz" });
  const games: RawGame[] = [
    { sans: ["e4", "d5", "exd5", "Qxd5", "Nc3", "Qa5", "d4", "Nf6", "Nf3", "c6"], opponentWhite: false },
    { sans: ["d4", "d5", "c4", "e6", "Nc3", "Nf6", "Nf3", "Be7", "e3", "O-O"], opponentWhite: true },
  ].map(({ sans, opponentWhite }, index) => ({
    provider, url: provider === "chesscom" ? `https://www.chess.com/game/live/${900001 + index}` : `https://lichess.org/TEST000${index}`,
    rated: true, rules: "chess", timeClass: "blitz", endTime: Math.floor(Date.now() / 1000) - index * 1000,
    white: { name: opponentWhite ? "humblelowkey" : "fixture-player", rating: 1500, result: "win" },
    black: { name: opponentWhite ? "fixture-player" : "humblelowkey", rating: 1500, result: "resigned" },
    result: "1-0", sans,
  }));
  return { request, games, cached: buildCachedPrepAnalysisReport(provider, request.normalizedUsername, games, { maxGames: 30, months: 24, timeClasses: ["blitz"], ratedOnly: true }, scoutRequestCacheKey(request), request) };
}

function exactFen(path: string[]) { const chess = new Chess(); for (const move of path) chess.move(move); return chess.fen(); }

describe("issue 2 analysis contract and position identity", () => {
  it.each(["chesscom", "lichess"] as const)("round trips e4 d5 and d4 at exact full FEN for %s", provider => {
    const { cached } = issue2Fixture(provider);
    expect(cached.report.dataQuality.parsed).toBe(2);
    for (const [playerColor, path, orientation] of [["white", ["e4", "d5"], "black"], ["black", ["d4"], "white"]] as const) {
      const chess = new Chess();
      const uci = path.map(san => { const move = chess.move(san); return move.from + move.to; });
      const state: PrepExplorerState = { version: 1, playerColor, orientation, selectedPath: [...path], selectedPly: path.length, reportCacheKey: cached.report.reportSnapshot!.id };
      const href = buildPositionAnalysisUrl({ reportCacheKey: state.reportCacheKey!, canonicalUciPath: uci, explorerContext: state, returnPath: `/prep/humblelowkey?provider=${provider}&tc=blitz&saved=7#opening-forecast` })!;
      const params = new URL(href, "https://chessotb.local").searchParams;
      const body = { subject: JSON.parse(params.get("subject")!) as AnalysisLaunchSubject };
      // Regression: stale prepResolveSchema required gameId and gave 400 here.
      expect(analysisResolveRequestSchema.safeParse(body).success).toBe(true);
      const outcome = resolveAnalysisWorkspace({ subject: body.subject, report: cached.report, snapshot: cached.analysisSnapshot, reportCreatedAt: cached.analysisSnapshot.createdAt });
      expect(outcome.ok).toBe(true);
      if (outcome.ok) {
        expect(outcome.workspace.position.fen).toBe(exactFen([...path]));
        expect(outcome.workspace.position.fen.split(" ").slice(-2)).toEqual(playerColor === "white" ? ["0", "2"] : ["0", "1"]);
        expect(outcome.workspace.position.sideToMove).toBe(playerColor);
        expect(outcome.workspace.position.orientation).toBe(orientation);
        expect(outcome.workspace.position.playerColor).toBe(playerColor);
      }
      const returned = new URL(params.get("return")!, "https://chessotb.local");
      expect(returned.searchParams.get("provider")).toBe(provider);
      expect(returned.searchParams.get("tc")).toBe("blitz");
      expect(returned.searchParams.get("saved")).toBe("7");
      expect(readPrepExplorerState(returned.search, state.reportCacheKey)).toEqual(state);
      expect(href).not.toContain("fen=");
      expect(body.subject.reportRecovery).toEqual({ provider, username: "humblelowkey", format: "blitz" });
    }
  });

  it("retains the entire branch independently of selected ply and rejects state from another report", () => {
    const state: PrepExplorerState = { version: 1, playerColor: "white", orientation: "black", selectedPath: ["e4", "d5", "exd5"], selectedPly: 2, reportCacheKey: "scope" };
    const url = new URL(buildPrepExplorerReturnUrl("/prep/humblelowkey?provider=chesscom&tc=rapid", state), "https://chessotb.local");
    expect(readPrepExplorerState(url.search, "scope")).toEqual(state);
    expect(readPrepExplorerState(url.search, "other")).toBeNull();
    expect(readPrepExplorerState("?explorer=%7Bbad")).toBeNull();
  });

  it("reconstructs only the same existing routing identity for an evicted bridge", () => {
    const { request } = issue2Fixture();
    const key = scoutRequestCacheKey(request);
    expect(analysisReportRequest(key)?.formats).toEqual(["blitz"]);
    expect(analysisReportRequest(key, { provider: "lichess", username: "humblelowkey", format: "blitz" })).toBeNull();
    expect(analysisReportRequest(key, { provider: "chesscom", username: "other", format: "blitz" })).toBeNull();
    expect(analysisReportRequest(encodeURIComponent(key))).toBeNull();
    expect(analysisReportRequest(key.replace("slaunch-3", "sunknown"))).toBeNull();
  });

  it("rejects arbitrary FEN, malformed/bounded paths, and legal non-report positions", () => {
    const { cached } = issue2Fixture();
    const subject = { kind: "report-position", reportCacheKey: cached.analysisSnapshot.reportCacheKey, canonicalUciPath: ["a2a3"] } as AnalysisLaunchSubject;
    expect(analysisResolveRequestSchema.safeParse({ subject: { ...subject, fen: exactFen(["a3"]) } }).success).toBe(false);
    expect(analysisResolveRequestSchema.safeParse({ subject: { ...subject, orientation: "sideways" } }).success).toBe(false);
    expect(analysisResolveRequestSchema.safeParse({ subject: { ...subject, canonicalUciPath: Array(513).fill("e2e4") } }).success).toBe(false);
    expect(analysisResolveRequestSchema.safeParse({ gameId: "legacy" }).success).toBe(false);
    expect(resolveAnalysisWorkspace({ subject, report: cached.report, snapshot: cached.analysisSnapshot, reportCreatedAt: cached.analysisSnapshot.createdAt })).toMatchObject({ ok: false, error: "position_not_in_report" });
  });

  it.each(["//evil.test/prep", "/preparation", "/prep/analysis?subject=x", "/prep\\evil", "https://evil.test/prep"])("rejects unsafe return destination %s", candidate => {
    expect(safePrepReturnUrl(candidate)).toBe("/prep");
  });
});
