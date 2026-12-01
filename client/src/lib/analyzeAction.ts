/** Trusted launch URLs carry report/game/path identifiers, never arbitrary FEN or PGN. */
import type { AnalysisLaunchSubject, PrepExplorerState } from "../../../shared/prepTypes";
import { analysisRecoveryFromReportKey } from "../../../shared/prepAnalysisRouting";
import { buildPrepExplorerReturnUrl, safePrepReturnUrl } from "./prepExplorerState";

type Provider = "lichess" | "chesscom" | "chessotb";

export function buildSourceGameAnalysisUrl(opts: {
  reportCacheKey: string;
  sourceGameUrl: string;
  provider: Provider;
  evidenceClaimId?: string;
  returnPath?: string;
  initialPly?: number;
  explorerContext?: PrepExplorerState;
}): string | null {
  const gameId = extractGameId(opts.sourceGameUrl, opts.provider);
  if (!gameId) return null;
  return buildAnalysisUrl({
    kind: "source-game", reportCacheKey: opts.reportCacheKey,
    sourceGameKey: `${opts.provider}:${gameId}`,
    initialPly: opts.initialPly ?? 0, evidenceClaimId: opts.evidenceClaimId,
  }, opts.returnPath, opts.explorerContext);
}

export function buildPositionAnalysisUrl(opts: {
  reportCacheKey: string;
  canonicalUciPath: string[];
  evidenceClaimId?: string;
  returnPath?: string;
  sourceGameUrl?: string;
  provider?: Provider;
  /** ForecastWalkthrough supplies this as the builder callback's second argument. */
  explorerContext?: PrepExplorerState;
}): string | null {
  if (opts.canonicalUciPath.length > 512 || !opts.canonicalUciPath.every(uci => /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci))) return null;
  const gameId = opts.sourceGameUrl && opts.provider ? extractGameId(opts.sourceGameUrl, opts.provider) : null;
  return buildAnalysisUrl({
    kind: "report-position", reportCacheKey: opts.reportCacheKey,
    canonicalUciPath: opts.canonicalUciPath, evidenceClaimId: opts.evidenceClaimId,
    sourceGameKey: gameId && opts.provider ? `${opts.provider}:${gameId}` : undefined,
  }, opts.returnPath, opts.explorerContext);
}

function buildAnalysisUrl(subject: AnalysisLaunchSubject, returnPath?: string, context?: PrepExplorerState): string {
  const params = new URLSearchParams();
  const reportRecovery = analysisRecoveryFromReportKey(subject.reportCacheKey);
  params.set("subject", JSON.stringify({ ...subject, ...(reportRecovery ? { reportRecovery } : {}), ...(context ? { playerColor: context.playerColor, orientation: context.orientation } : {}) }));
  if (returnPath || context) params.set("return", context
    ? buildPrepExplorerReturnUrl(returnPath ?? "/prep", { ...context, reportCacheKey: subject.reportCacheKey })
    : safePrepReturnUrl(returnPath));
  return `/prep/analysis?${params.toString()}`;
}

function extractGameId(url: string, provider: Provider): string | null {
  if (provider === "lichess") return url.match(/lichess\.org\/([A-Za-z0-9]{8})(?:\/|$|\?)/)?.[1] ?? null;
  if (provider === "chesscom") return url.match(/chess\.com\/game\/(?:live|daily)\/(\d+)/)?.[1] ?? null;
  return url.split("/").filter(Boolean).pop() ?? null;
}

export function isEligibleForAnalysis(opts: { url: string; result: string; rules: string }): boolean {
  return Boolean(opts.url) && opts.result !== "*" && opts.rules === "chess";
}
