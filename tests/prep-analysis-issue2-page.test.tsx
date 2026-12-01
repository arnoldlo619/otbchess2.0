// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PrepAnalysis from "../client/src/pages/PrepAnalysis";
import { buildPositionAnalysisUrl } from "../client/src/lib/analyzeAction";
import { Chess } from "chess.js";
import type { TrustedAnalysisWorkspace } from "../shared/prepTypes";

const runtime = vi.hoisted(() => ({ authFetch: vi.fn(), navigate: vi.fn() }));
vi.mock("../client/src/lib/apiFetch", () => ({ authFetch: runtime.authFetch }));
vi.mock("wouter", () => ({ useLocation: () => [window.location.pathname, runtime.navigate], useSearch: () => decodeURI(window.location.search) }));
vi.mock("../client/src/contexts/ThemeContext", () => ({ useTheme: () => ({ theme: "light" }) }));
vi.mock("../client/src/components/NavLogo", () => ({ NavLogo: () => <div /> }));
vi.mock("../client/src/components/AvatarNavDropdown", () => ({ AvatarNavDropdown: () => <div /> }));
vi.mock("../client/src/components/prep/LichessEmbed", () => ({ LichessEmbed: ({ embedUrl }: { embedUrl: string }) => <div data-testid="verified-embed" data-url={embedUrl} /> }));
vi.mock("react-chessboard", () => ({ Chessboard: ({ options }: { options: { position: string; boardOrientation: string } }) => <div data-testid="retained-board" data-fen={options.position} data-orientation={options.boardOrientation} /> }));
const key = "v5:chesscom:humblelowkey:frapid+blitz+bullet:mstandard:g30:slaunch-3";
const targetFen = "rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2";
const href = buildPositionAnalysisUrl({ reportCacheKey: key, canonicalUciPath: ["e2e4", "d7d5"], returnPath: "/prep/humblelowkey?provider=chesscom&tc=all", explorerContext: { version: 1, playerColor: "white", orientation: "black", selectedPath: ["e4", "d5", "exd5"], selectedPly: 2 } })!;
const workspace: TrustedAnalysisWorkspace = { reportCacheKey: key, reportSnapshotVersion: "test", launchKind: "report-position", position: { ply: 2, fen: targetFen, sideToMove: "white", sanBreadcrumb: ["e4", "d5"], uciPath: ["e2e4", "d7d5"], orientation: "black", playerColor: "white" }, sourceProvenance: { provider: "chesscom", reportCreatedAt: "2026-01-01" } };
beforeEach(() => {
  runtime.authFetch.mockReset(); runtime.navigate.mockReset();
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: vi.fn() });
  window.history.replaceState(null, "", href);
});
afterEach(() => { cleanup(); window.history.replaceState(null, "", "/"); vi.restoreAllMocks(); });

describe("issue 2 supporting analysis recovery UI", () => {
  it("retains full FEN, orientation, Copy FEN, retry and exact back route when the report cannot load", async () => {
    runtime.authFetch.mockResolvedValue({ ok: false, status: 404, json: async () => ({ ok: false, message: "Report recovery unavailable." }) });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    render(<PrepAnalysis />);
    await screen.findByRole("heading", { name: "Analysis unavailable" });
    expect(screen.getByTestId("retained-board").dataset.fen).toBe(targetFen);
    expect(screen.getByTestId("retained-board").dataset.orientation).toBe("black");
    expect(screen.queryByTestId("verified-embed")).toBeNull();
    expect(screen.getByText("Selected position retained · White to move")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Copy FEN" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(targetFen));
    fireEvent.click(screen.getByRole("button", { name: "Back to Matchup Prep" }));
    expect(runtime.navigate).toHaveBeenCalledWith(new URL(href, window.location.origin).searchParams.get("return"));
    runtime.authFetch.mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true, workspace }) });
    fireEvent.click(screen.getByRole("button", { name: "Retry supporting analysis" }));
    await screen.findByRole("heading", { name: "Position Analysis" });
    expect(runtime.authFetch).toHaveBeenCalledTimes(2);
    expect(screen.getByText(targetFen)).toBeTruthy();
  });

  it("starts from trusted exact FEN and replays selected move controls without a source-game PGN", async () => {
    runtime.authFetch.mockResolvedValue({ ok: true, status: 200, json: async () => ({ ok: true, workspace }) });
    render(<PrepAnalysis />);
    await screen.findByRole("heading", { name: "Position Analysis" });
    expect(screen.getByText(targetFen)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Previous move" }));
    const chess = new Chess(); chess.move("e4");
    expect(screen.getByText(chess.fen())).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Go to start" }));
    expect(screen.getByText(new Chess().fen())).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Reset analysis board to selected position" }));
    expect(screen.getByText(targetFen)).toBeTruthy();
  });
});
