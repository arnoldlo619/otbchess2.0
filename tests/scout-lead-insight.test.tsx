// @vitest-environment jsdom
import { Chess } from "chess.js";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { scoutLeadInsights, distinctScoutTasks } from "../shared/scoutLeadInsight";
import { scoutFixFixture } from "./fixtures/scout-four-fixes";
import { V3ScoutReportTab } from "../client/src/components/prep/V3ScoutReportTab";

vi.mock("../client/src/hooks/useChessAvatar", () => ({ useChessAvatar: () => ({ url: null, status: "loaded" }) }));
vi.mock("react-chessboard", () => ({ Chessboard: ({ options }: { options: { position: string; boardOrientation: string } }) => <div data-testid="practice-board" data-fen={options.position} data-orientation={options.boardOrientation} /> }));
const tokens = { card: "rounded-xl border", textPrimary: "text-black", textSecondary: "text-black", textTertiary: "text-black", divider: "border-gray-300" };
afterEach(() => { cleanup(); window.history.replaceState({}, "", "/"); vi.restoreAllMocks(); });

describe("Specific playable Scout lead", () => {
  it("uses 9/9 games reaching e4 for the Black reply, not 30 total or 16 Black games", () => {
    const [lead] = scoutLeadInsights(scoutFixFixture().report);
    expect(lead.statement).toBe("When humblelowkey faced 1.e4 as Black, they replied 1...d5 in 9 of 9 games.");
    expect(lead).toMatchObject({ count: 9, denominator: 9, playerColor: "white", path: ["e4", "d5"], actionLabel: "Practice after 1...d5", sparse: false });
  });

  it("counts the opponent's White first move against all their White games", () => {
    const white = scoutLeadInsights(scoutFixFixture().report).find(insight => insight.path.length === 1);
    expect(white?.statement).toBe("As White, humblelowkey opened 1.d4 in 14 of 14 games.");
    expect(white?.playerColor).toBe("black");
  });

  it("derives different insight copy from Rapid rather than hardcoding audit history", () => {
    const [lead] = scoutLeadInsights(scoutFixFixture("chesscom", "rapid").report);
    expect(lead.statement).toBe("When humblelowkey faced 1.e4 as Black, they replied 1...c5 in 16 of 16 games.");
  });

  it("qualifies sparse evidence and cannot let a deep twice-seen branch displace the lead", () => {
    const report = scoutFixFixture().report;
    const parent = report.openingForecast.black.find(branch => branch.moveSan === "e4")!;
    parent.children[0].children[0].children[0].count = 2;
    parent.children[0].children[0].children[0].parentGames = 2;
    expect(scoutLeadInsights(report)[0].path).toEqual(["e4", "d5"]);
    report.opponent.record = { white: { w: 0, d: 0, l: 0 }, black: { w: 0, d: 0, l: 2 } };
    report.openingForecast.white = [];
    report.openingForecast.black = [{ ...parent, count: 2, parentGames: 2, children: [{ ...parent.children[0], count: 2, parentGames: 2, children: [] }] }];
    expect(scoutLeadInsights(report)[0].sparse).toBe(true);
  });

  it("drops illegal paths and never claims a user candidate was the opponent's move", () => {
    const report = scoutFixFixture().report;
    const insights = scoutLeadInsights(report);
    expect(insights.some(insight => insight.opponentColor === "black" && insight.path.length === 1)).toBe(false);
    report.openingForecast = { white: [{ ...report.openingForecast.white[0], moveSan: "Qh8", children: [] }], black: [] };
    expect(scoutLeadInsights(report)).toEqual([]);
  });

  it("removes repeat Expect/Prepare/Practice fallback cards", () => {
    const report = scoutFixFixture().report;
    expect(distinctScoutTasks(report.scoutBrief ?? [], scoutLeadInsights(report)[0]).every(action => action.kind !== "opening_tendency")).toBe(true);
  });

  it("puts the lead before metadata, preserves the compact win-rate header, and practices exact FEN", () => {
    window.history.replaceState({}, "", "/prep/humblelowkey?provider=chesscom&tc=all");
    const { report } = scoutFixFixture();
    render(<V3ScoutReportTab report={report} isDark={false} t={tokens} reportCacheKey={report.reportSnapshot!.id} />);
    expect(screen.getByTestId("scout-active-scope").textContent).toBe("Chess.com · All formats");
    expect(screen.getByText("43% as White")).toBeTruthy();
    expect(screen.getByText("63% as Black")).toBeTruthy();
    expect(screen.getAllByTestId("scout-lead-insight")[0].compareDocumentPosition(screen.getByText("Games analyzed")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByText(/No repeated filler/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Practice after 1...d5" }));
    const chess = new Chess(); chess.move("e4"); chess.move("d5");
    expect(screen.getByTestId("practice-board").dataset.fen).toBe(chess.fen());
    expect(chess.turn()).toBe("w");
    expect(screen.getByRole("button", { name: "White", exact: true }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("practice-board").dataset.orientation).toBe("white");
    fireEvent.click(screen.getByRole("button", { name: "Practice after 1.d4" }));
    const d4 = new Chess(); d4.move("d4");
    expect(screen.getByTestId("practice-board").dataset.fen).toBe(d4.fen());
    expect(screen.getByRole("button", { name: "Black", exact: true }).getAttribute("aria-pressed")).toBe("true");
  });
});
