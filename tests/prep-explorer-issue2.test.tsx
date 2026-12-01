// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Chess } from "chess.js";
import { ForecastWalkthrough } from "../client/src/components/prep/ForecastWalkthrough";
import { buildPositionAnalysisUrl } from "../client/src/lib/analyzeAction";
import { buildPrepExplorerReturnUrl, readPrepExplorerState } from "../client/src/lib/prepExplorerState";
import type { ForecastBranch, PrepExplorerState } from "../shared/prepTypes";

vi.mock("react-chessboard", () => ({ Chessboard: ({ options }: { options: { position: string; boardOrientation: string; arrows: unknown[] } }) => <div data-testid="board" data-fen={options.position} data-orientation={options.boardOrientation} data-arrows={options.arrows.length} /> }));
const tokens = { card: "rounded", textPrimary: "text-forest", textSecondary: "text-secondary", textTertiary: "text-tertiary" };
const branch = (moveSan: string, actor: "user" | "opponent", children: ForecastBranch[] = []): ForecastBranch => ({ moveSan, actor, children, count: 9, pct: 1, parentGames: 9, score: 0.5, wins: 4, draws: 1, losses: 4 });
const forecast = { black: [branch("e4", "user", [branch("d5", "opponent", [branch("exd5", "user")])])], white: [branch("d4", "opponent", [branch("d5", "user")])] };
const key = "v5:chesscom:humblelowkey:fblitz:mstandard:g30:slaunch-3";
function fen(path: string[]) { const chess = new Chess(); path.forEach(move => chess.move(move)); return chess.fen(); }
function explorer(extra: Partial<Parameters<typeof ForecastWalkthrough>[0]> = {}) {
  return <ForecastWalkthrough openingForecast={forecast} opponentUsername="humblelowkey" reportCacheKey={key} isDark={false} t={tokens} analysisHrefForUciPath={(canonicalUciPath, explorerContext) => buildPositionAnalysisUrl({ reportCacheKey: key, canonicalUciPath, explorerContext, returnPath: `${window.location.pathname}${window.location.search}` })} {...extra} />;
}
beforeEach(() => { window.history.replaceState(null, "", "/prep/humblelowkey?provider=chesscom&tc=blitz"); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); window.history.replaceState(null, "", "/"); });

describe("issue 2 Legal Line Explorer round trip", () => {
  it("persists selected branch, selected ply and manual flip separately in the exact analysis return URL", () => {
    render(explorer());
    fireEvent.click(screen.getByRole("button", { name: /Your candidate: e4/ }));
    fireEvent.click(screen.getByRole("button", { name: /humblelowkey's tendency: d5/ }));
    fireEvent.click(screen.getByRole("button", { name: /Your candidate: exd5/ }));
    fireEvent.click(screen.getByRole("button", { name: "Previous move" }));
    fireEvent.click(screen.getByRole("button", { name: "Flip board orientation" }));
    expect(screen.getByTestId("board").dataset.fen).toBe(fen(["e4", "d5"]));
    const anchor = screen.getByRole("link", { name: /Open supporting analysis/ });
    const params = new URL(anchor.getAttribute("href")!, window.location.origin).searchParams;
    const subject = JSON.parse(params.get("subject")!);
    expect(subject).toMatchObject({ canonicalUciPath: ["e2e4", "d7d5"], playerColor: "white", orientation: "black" });
    const expected: PrepExplorerState = { version: 1, playerColor: "white", orientation: "black", selectedPath: ["e4", "d5", "exd5"], selectedPly: 2, reportCacheKey: key };
    expect(readPrepExplorerState(new URL(params.get("return")!, window.location.origin).search, key)).toEqual(expected);
    expect(readPrepExplorerState(window.location.search, key)).toEqual(expected);
    cleanup();
    // The same history URL is used for browser Back and a refreshed return route.
    render(explorer());
    expect(screen.getByTestId("board").dataset.fen).toBe(fen(["e4", "d5"]));
    expect(screen.getByTestId("board").dataset.orientation).toBe("black");
    expect(screen.getByRole("button", { name: "White" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Next move" }));
    expect(screen.getByTestId("board").dataset.fen).toBe(fen(["e4", "d5", "exd5"]));
  });

  it("restores Back/Forward explorer state without conflating orientation and playing color", () => {
    render(explorer());
    const state: PrepExplorerState = { version: 1, playerColor: "black", orientation: "white", selectedPath: ["d4", "d5"], selectedPly: 1, reportCacheKey: key };
    window.history.replaceState(null, "", buildPrepExplorerReturnUrl("/prep/humblelowkey?provider=chesscom&tc=blitz", state));
    fireEvent(window, new PopStateEvent("popstate"));
    expect(screen.getByTestId("board").dataset.fen).toBe(fen(["d4"]));
    expect(screen.getByTestId("board").dataset.orientation).toBe("white");
    expect(screen.getByRole("button", { name: "Black" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Select position after d5, ply 2" })).toBeTruthy();
  });

  it("practice target sets the matching legal path and color, clears hover and orients to player on every revision", () => {
    const scrollIntoView = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: scrollIntoView });
    const { rerender } = render(explorer());
    fireEvent.mouseEnter(screen.getByRole("button", { name: /Your candidate: e4/ }));
    expect(screen.getByTestId("board").dataset.arrows).toBe("1");
    rerender(explorer({ practiceTarget: { playerColor: "white", path: ["e4", "d5"], revision: 1 } }));
    expect(screen.getByTestId("board").dataset.fen).toBe(fen(["e4", "d5"]));
    expect(screen.getByTestId("board").dataset.arrows).toBe("0");
    expect(scrollIntoView).toHaveBeenCalled();
    rerender(explorer({ practiceTarget: { playerColor: "black", path: ["d4"], revision: 2 } }));
    expect(screen.getByTestId("board").dataset.fen).toBe(fen(["d4"]));
    expect(screen.getByTestId("board").dataset.orientation).toBe("black");
    fireEvent.click(screen.getByRole("button", { name: "Flip board orientation" }));
    rerender(explorer({ practiceTarget: { playerColor: "black", path: ["d4"], revision: 3 } }));
    expect(screen.getByTestId("board").dataset.orientation).toBe("black");
  });

  it("keeps both actors' light move text forest in candidates and selected sequence, retaining dark tokens", () => {
    const { rerender } = render(explorer());
    expect(screen.getByText("e4").className).toContain("text-[#234f31]");
    fireEvent.click(screen.getByRole("button", { name: /Your candidate: e4/ }));
    expect(screen.getByText("d5").className).toContain("text-[#234f31]");
    fireEvent.click(screen.getByRole("button", { name: /humblelowkey's tendency: d5/ }));
    expect(screen.getByRole("button", { name: "Select position after d5, ply 2" }).className).toContain("text-[#234f31]");
    expect(screen.getByText("exd5").className).toContain("text-[#234f31]");
    rerender(explorer({ isDark: true }));
    expect(screen.getByText("exd5").className).toContain("text-[#FFF598]");
    expect(screen.getByRole("button", { name: "Select position after d5, ply 2" }).className).toContain("text-[#d1f5ba]");
  });
});
