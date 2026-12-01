import { Chess } from "chess.js";
import type { PrepExplorerState } from "../../../shared/prepTypes";

export const PREP_EXPLORER_PARAM = "explorer";
const LOCAL_BASE = "https://chessotb.local";

/** Only a local report route may be used as an analysis return destination. */
export function safePrepReturnUrl(candidate?: string | null): string {
  if (!candidate?.startsWith("/") || candidate.startsWith("//") || candidate.includes("\\")) return "/prep";
  try {
    const url = new URL(candidate, LOCAL_BASE);
    if (url.origin !== LOCAL_BASE || !/^\/prep(?:\/[^/]+)?\/?$/.test(url.pathname) || /^\/prep\/analysis\/?$/.test(url.pathname)) return "/prep";
    return `${url.pathname}${url.search}${url.hash}`;
  } catch { return "/prep"; }
}

export function replayExplorerPath(path: string[]) {
  const chess = new Chess();
  const uci: string[] = [];
  const sans: string[] = [];
  try {
    for (const san of path) {
      const move = chess.move(san);
      sans.push(move.san);
      uci.push(move.from + move.to + (move.promotion ?? ""));
    }
    return { fen: chess.fen(), uci, sans, sideToMove: chess.turn() === "w" ? "white" as const : "black" as const };
  } catch { return null; }
}

export function parsePrepExplorerState(value: unknown): PrepExplorerState | null {
  if (!value || typeof value !== "object") return null;
  const state = value as PrepExplorerState;
  if (state.version !== 1 || !["white", "black"].includes(state.playerColor) || !["white", "black"].includes(state.orientation)) return null;
  if (!Array.isArray(state.selectedPath) || state.selectedPath.length > 512 || !state.selectedPath.every(san => typeof san === "string" && san.length > 0 && san.length <= 32)) return null;
  if (!Number.isInteger(state.selectedPly) || state.selectedPly < 0 || state.selectedPly > state.selectedPath.length) return null;
  if (state.reportCacheKey !== undefined && (typeof state.reportCacheKey !== "string" || state.reportCacheKey.length > 300)) return null;
  if (!replayExplorerPath(state.selectedPath)) return null;
  return { version: 1, playerColor: state.playerColor, orientation: state.orientation, selectedPath: [...state.selectedPath], selectedPly: state.selectedPly, ...(state.reportCacheKey ? { reportCacheKey: state.reportCacheKey } : {}) };
}

export function readPrepExplorerState(search?: string, reportCacheKey?: string): PrepExplorerState | null {
  try {
    const params = new URLSearchParams(search ?? (typeof window === "undefined" ? "" : window.location.search));
    const raw = params.get(PREP_EXPLORER_PARAM);
    if (!raw || raw.length > 20_000) return null;
    const state = parsePrepExplorerState(JSON.parse(raw));
    if (state?.reportCacheKey && reportCacheKey && state.reportCacheKey !== reportCacheKey) return null;
    return state;
  } catch { return null; }
}

/** Provider, format, saved-report scope, and other report query fields are retained. */
export function buildPrepExplorerReturnUrl(returnPath: string, state: PrepExplorerState): string {
  const url = new URL(safePrepReturnUrl(returnPath), LOCAL_BASE);
  const valid = parsePrepExplorerState(state);
  if (valid) {
    url.searchParams.set(PREP_EXPLORER_PARAM, JSON.stringify(valid));
    url.searchParams.set("explorerColor", valid.playerColor);
    url.hash = "opening-forecast";
  }
  return `${url.pathname}${url.search}${url.hash}`;
}

/** Replace the report history entry before launch so browser Back restores it too. */
export function persistPrepExplorerState(state: PrepExplorerState): void {
  if (typeof window === "undefined" || !/^\/prep\/.+/.test(window.location.pathname) || window.location.pathname === "/prep/analysis") return;
  const next = buildPrepExplorerReturnUrl(`${window.location.pathname}${window.location.search}${window.location.hash}`, state);
  const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (next !== current) window.history.replaceState(window.history.state, "", next);
}
