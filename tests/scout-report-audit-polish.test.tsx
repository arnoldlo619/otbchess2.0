// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PrepExportCard } from "../client/src/components/prep/PrepExportCard";
import { V3ScoutReportTab } from "../client/src/components/prep/V3ScoutReportTab";
import type { ScoutReportV3 } from "../shared/prepTypes";
import { scoutFixFixture } from "./fixtures/scout-four-fixes";

vi.mock("../client/src/hooks/useChessAvatar", () => ({ useChessAvatar: () => ({ url: null, status: "loaded" }) }));
vi.mock("react-chessboard", () => ({ Chessboard: () => <div data-testid="audit-practice-board" /> }));

const tokens = { card: "rounded-xl border", textPrimary: "text-black", textSecondary: "text-black", textTertiary: "text-black", divider: "border-gray-300" };
const baseReport = scoutFixFixture().report;
const balancedRecord = { white: { w: 8, d: 2, l: 8 }, black: { w: 6, d: 0, l: 6 } };
const strongRecord = { white: { w: 12, d: 2, l: 1 }, black: { w: 12, d: 0, l: 3 } };
const emptyRecord = { white: { w: 0, d: 0, l: 0 }, black: { w: 0, d: 0, l: 0 } };

function reportFixture(record: ScoutReportV3["opponent"]["record"] = balancedRecord, tier: "free" | "pro" = "pro", username = "humblelowkey"): ScoutReportV3 {
  const report = structuredClone(baseReport);
  report.opponent.record = structuredClone(record);
  report.opponent.username = username;
  report.reportSnapshot!.activeRequest.normalizedUsername = username;
  report.reportSnapshot!.activeRequest.displayUsername = username;
  report.access = { tier, detailedInsightsAvailable: tier === "pro" };
  return report;
}

function renderReport(report: ScoutReportV3, isDark = false) {
  return render(<V3ScoutReportTab report={report} isDark={isDark} t={tokens} reportCacheKey={report.reportSnapshot?.id} />);
}

function assertScore(metric: HTMLElement, expected: string) {
  expect(metric.textContent?.replace(/\s+/g, " ").trim()).toBe(`Score %${expected}`);
  expect(metric.textContent).not.toMatch(/Opponent win rate|NaN|Infinity/);
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Scout report score presentation", () => {
  it.each([
    { tier: "free" as const, isDark: false },
    { tier: "free" as const, isDark: true },
    { tier: "pro" as const, isDark: false },
    { tier: "pro" as const, isDark: true },
  ])("shows the combined opponent 14–2–14 score without relabeling the pure-win header ($tier, dark=$isDark)", ({ tier, isDark }) => {
    renderReport(reportFixture(balancedRecord, tier), isDark);

    const metric = screen.getByTestId("scout-score-metric");
    expect(within(metric).getByText("Score %", { exact: true }).tagName).toBe("DT");
    const definition = within(metric).getByRole("definition");
    expect(definition.textContent).toBe("50% · 14–2–14 (W–D–L)");
    assertScore(metric, "50% · 14–2–14 (W–D–L)");
    expect(screen.getByText("44% as White").closest("p")?.textContent).toBe("44% as White · 50% as Black");
    expect(screen.queryByText("Opponent win rate")).toBeNull();
    expect(metric.closest(".hidden, .print\\:hidden, [aria-hidden='true']")).toBeNull();
  });

  it("rounds the opponent's combined 24–2–4 score to 83%, including draws", () => {
    renderReport(reportFixture(strongRecord));
    assertScore(screen.getByTestId("scout-score-metric"), "83% · 24–2–4 (W–D–L)");
  });

  it("preserves Unavailable and an explicit empty W–D–L record rather than inventing a zero score", () => {
    renderReport(reportFixture(emptyRecord));
    assertScore(screen.getByTestId("scout-score-metric"), "Unavailable · 0–0–0 (W–D–L)");
    expect(screen.getByTestId("scout-score-metric").textContent).not.toContain("0%");
  });

  it("does not mutate the report's calculations, forecasts, actions, or access while rendering and exporting", () => {
    const report = reportFixture();
    const before = structuredClone(report);
    const rendered = renderReport(report);
    rendered.unmount();
    render(<PrepExportCard report={report} />);
    expect(report).toEqual(before);
  });
});

describe("Scout export score presentation", () => {
  it.each([
    { tier: "free" as const, record: balancedRecord, expected: "50% · 14–2–14 (W–D–L)" },
    { tier: "pro" as const, record: balancedRecord, expected: "50% · 14–2–14 (W–D–L)" },
    { tier: "pro" as const, record: strongRecord, expected: "83% · 24–2–4 (W–D–L)" },
    { tier: "free" as const, record: emptyRecord, expected: "Unavailable · 0–0–0 (W–D–L)" },
  ])("exports the same combined score for $tier: $expected", ({ tier, record, expected }) => {
    const report = reportFixture(record, tier);
    const rendered = renderReport(report);
    const reportValue = screen.getByTestId("scout-score-metric").textContent;
    rendered.unmount();
    render(<PrepExportCard report={report} />);

    const metric = screen.getByTestId("scout-export-score-metric");
    assertScore(metric, expected);
    expect(metric.textContent).toBe(reportValue);
    expect(screen.queryByText("Opponent win rate")).toBeNull();
  });

  it("retains 44% as White · 50% as Black as a separate compact pure-win export header", () => {
    render(<PrepExportCard report={reportFixture()} />);
    const summary = screen.getByText("44% as White · 50% as Black", { exact: true });
    expect(summary.closest("header")).not.toBeNull();
    expect(screen.getByTestId("scout-export-score-metric").contains(summary)).toBe(false);
  });

  it("keeps legacy snapshot guards in the report and export", () => {
    const report = reportFixture();
    delete report.reportSnapshot;
    const rendered = renderReport(report);
    expect(screen.getByRole("heading", { name: "Update this report" })).toBeTruthy();
    expect(screen.queryByTestId("scout-score-metric")).toBeNull();
    rendered.unmount();
    const exported = render(<PrepExportCard report={report} />);
    expect(exported.container.childElementCount).toBe(0);
  });
});

describe("Scout opponent identity responsive layout contracts (pixel acceptance is browser-owned)", () => {
  it.each([
    { width: 320, username: "humblelowkey" },
    { width: 390, username: "humblelowkey" },
    { width: 430, username: "humblelowkey" },
    { width: 320, username: "humblelowkey_12345678" },
    { width: 390, username: "humblelowkey_12345678" },
    { width: 430, username: "humblelowkey_12345678" },
  ])("provides full-width wrapping identity without truncation at $width px for $username", ({ width, username }) => {
    vi.stubGlobal("innerWidth", width);
    renderReport(reportFixture(balancedRecord, "free", username));
    const name = screen.getByRole("heading", { level: 1, name: username });
    const nameBlock = name.parentElement!;
    const identity = nameBlock.parentElement!;
    const avatar = screen.getByTestId("scout-report-opponent-avatar");

    expect(name.textContent).toBe(username);
    expect(name.id).toBe("scout-report-title");
    expect(avatar.parentElement).toBe(identity);
    expect(identity.className.split(" ")).toEqual(expect.arrayContaining(["w-full", "min-w-0", "flex-col", "items-start"]));
    expect(nameBlock.className.split(" ")).toEqual(expect.arrayContaining(["w-full", "min-w-0"]));
    expect(name.className.split(" ")).toEqual(expect.arrayContaining(["break-words", "text-3xl"]));
    for (const element of [name, nameBlock, identity]) {
      expect(element.className).not.toMatch(/truncate|text-ellipsis|line-clamp|whitespace-nowrap|overflow-x-(auto|scroll)/);
    }
  });

  it("preserves desktop side-by-side identity and current text-5xl display typography", () => {
    vi.stubGlobal("innerWidth", 1280);
    renderReport(reportFixture());
    const name = screen.getByRole("heading", { level: 1, name: "humblelowkey" });
    expect(name.parentElement!.parentElement!.className.split(" ")).toEqual(expect.arrayContaining(["sm:w-auto", "sm:flex-row", "sm:items-center", "sm:gap-4"]));
    expect(name.className.split(" ")).toEqual(expect.arrayContaining(["sm:text-5xl", "font-black", "uppercase", "italic", "tracking-[-0.05em]"]));
    expect(name.style.fontFamily).toBe("\"Clash Display\", sans-serif");
  });
});
