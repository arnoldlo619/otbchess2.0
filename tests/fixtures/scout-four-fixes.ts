import type { Provider, RawGame, ScoutFormatFilter } from "../../shared/prepTypes";
import { createActiveScoutRequest, formatsForFilter, scoutRequestCacheKey } from "../../shared/scoutRequest";
import { buildCachedPrepAnalysisReport } from "../../server/prep/buildReport";

/** Synthetic test data only; never installed as a production profile/report. */
export function scoutFixFixture(provider: Provider = "chesscom", format: ScoutFormatFilter = "all") {
  const username = "humblelowkey";
  const request = createActiveScoutRequest({ platform: provider, displayUsername: username, format });
  const rapid = format === "rapid";
  const now = Math.floor(Date.now() / 1000);
  const games: RawGame[] = Array.from({ length: 30 }, (_, index) => {
    const opponentWhite = index < 14;
    const sans = rapid
      ? opponentWhite ? ["e4", "e5", "Nf3", "Nc6", "Bc4", "Nf6", "d3", "Bc5", "O-O", "O-O"] : ["e4", "c5", "Nf3", "d6", "d4", "cxd4", "Nxd4", "Nf6", "Nc3", "a6"]
      : opponentWhite ? ["d4", "d5", "c4", "e6", "Nc3", "Nf6", "Bg5", "Be7", "e3", "O-O"] : index < 23 ? ["e4", "d5", "exd5", "Qxd5", "Nc3", "Qa5", "Nf3", "c6", "d4", "Nf6"] : ["d4", "d5", "c4", "e6", "Nc3", "Nf6", "Bg5", "Be7", "e3", "O-O"];
    const opponentWon = opponentWhite ? index < 6 : index < 24;
    const draw = index === 6;
    const result = draw ? "1/2-1/2" : opponentWon === opponentWhite ? "1-0" : "0-1";
    return {
      provider,
      url: provider === "chesscom" ? `https://www.chess.com/game/live/${900000 + index}` : `https://lichess.org/${String(index).padStart(8, "a")}`,
      rated: true, rules: "chess", timeClass: rapid ? "rapid" : format === "bullet" ? "bullet" : "blitz",
      endTime: now - (index + 1) * 86400,
      white: { name: opponentWhite ? username : `fixture-${index}`, rating: rapid ? 1700 : provider === "lichess" ? 2200 : 1340, result: result === "1-0" ? "win" : draw ? "agreed" : "resigned" },
      black: { name: opponentWhite ? `fixture-${index}` : username, rating: rapid ? 1700 : provider === "lichess" ? 2200 : 1340, result: result === "0-1" ? "win" : draw ? "agreed" : "resigned" },
      result, sans,
    };
  });
  const cached = buildCachedPrepAnalysisReport(provider, username, games, { maxGames: 30, months: 24, timeClasses: formatsForFilter(format), ratedOnly: true }, scoutRequestCacheKey(request), request);
  cached.report.access = { tier: "pro", detailedInsightsAvailable: true };
  return cached;
}
