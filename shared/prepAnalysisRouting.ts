import type { ActiveScoutRequest, AnalysisReportRecovery } from "./prepTypes.js";
import { createActiveScoutRequest, scoutRequestCacheKey } from "./scoutRequest.js";

/** Recover only a current normalized report scope; never let recovery substitute another report. */
export function analysisReportRequest(reportCacheKey: string, recovery?: AnalysisReportRecovery): ActiveScoutRequest | null {
  let scope = recovery;
  if (!scope) {
    const parts = reportCacheKey.split(":");
    if (parts.length !== 7 || parts[0] !== "v5" || !["lichess", "chesscom"].includes(parts[1])) return null;
    const format = parts[3] === "frapid+blitz+bullet" ? "all" : parts[3].slice(1);
    if (!["all", "rapid", "blitz", "bullet"].includes(format)) return null;
    scope = { provider: parts[1] as AnalysisReportRecovery["provider"], username: parts[2], format: format as AnalysisReportRecovery["format"] };
  }
  if (!["lichess", "chesscom"].includes(scope.provider) || !["all", "rapid", "blitz", "bullet"].includes(scope.format) || !/^[a-zA-Z0-9_-]{2,50}$/.test(scope.username)) return null;
  const request = createActiveScoutRequest({ platform: scope.provider, displayUsername: scope.username, format: scope.format });
  return scoutRequestCacheKey(request) === reportCacheKey ? request : null;
}

export function analysisRecoveryFromReportKey(reportCacheKey: string): AnalysisReportRecovery | undefined {
  const request = analysisReportRequest(reportCacheKey);
  if (!request) return undefined;
  return { provider: request.platform, username: request.normalizedUsername, format: request.formats.length === 1 ? request.formats[0] : "all" };
}
