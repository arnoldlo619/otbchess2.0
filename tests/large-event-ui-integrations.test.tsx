// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";
import * as jsxRuntime from "react/jsx-runtime";
import type { ReactNode } from "react";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { SwissPhaseSummaryModal } from "../client/src/components/SwissPhaseSummaryModal";
import type { DirectorState } from "../client/src/lib/directorState";
import { getLargeEventOfficialResults, getOfficialTournamentStandings } from "../client/src/lib/largeEvent";
import { computeAllPerformances } from "../client/src/lib/performanceStats";
import { getStandings, type Game } from "../client/src/lib/tournamentData";
import { largeEventSwissFixture } from "./fixtures/large-event-audit";

const source = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");
const directorSource = source("client/src/pages/Director.tsx");

// Execute the actual page-owned JSX expression, not a copied podium implementation.
// This keeps the regression scoped to the banner without mounting unrelated auth,
// timers, SSE and director controls. Pixel acceptance remains browser-owned.
function completionBannerExpression(): string {
  const file = ts.createSourceFile("Director.tsx", directorSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let expression = "";
  function visit(node: ts.Node) {
    if (ts.isJsxExpression(node) && node.expression) {
      const text = node.expression.getText(file);
      if (text.startsWith("allResultsIn && !canGenerateNext") && text.includes('data-testid="tournament-completion-banner"')) {
        expression = text;
        return;
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  if (!expression) throw new Error("Director completion banner expression not found");
  return expression;
}

function renderCompletionBanner(state: DirectorState, isDark = false) {
  const Icon = () => <span aria-hidden="true" />;
  const context = {
    allResultsIn: true,
    canGenerateNext: false,
    state,
    officialStandings: getOfficialTournamentStandings(state),
    getLargeEventOfficialResults,
    getStandings,
    tournamentCompleteRef: { current: null },
    tournamentId: state.tournamentId,
    tournamentConfig: null,
    isDark,
    showSecondaryActions: false,
    Trophy: Icon,
    BarChart3: Icon,
    ChevronDown: Icon,
    Pencil: Icon,
    X: Icon,
    PlayerAvatar: Icon,
  };
  const compiled = ts.transpileModule(`const { ${Object.keys(context).join(", ")} } = context; module.exports = (${completionBannerExpression()});`, {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const module = { exports: {} as ReactNode };
  const run = new Function("context", "module", "exports", "require", compiled);
  run(context, module, module.exports, (name: string) => {
    if (name !== "react/jsx-runtime") throw new Error(`Unexpected banner dependency: ${name}`);
    return jsxRuntime;
  });
  return render(module.exports);
}

function finalFixture(consolation = true): DirectorState {
  const base = largeEventSwissFixture(16);
  // The lowest Swiss seed wins the final; cached points deliberately favor seed 1.
  // The banner must use placement identity and game-based statistics, not either cache.
  const games: Game[] = [
    { id: "ui-final", round: 6, board: 1, whiteId: base.players[15].id, blackId: base.players[14].id, result: "1-0" },
    ...(consolation ? [{ id: "ui-third", round: 6, board: 2, whiteId: base.players[13].id, blackId: base.players[12].id, result: "0-1" as const, isThirdPlace: true }] : []),
  ];
  return {
    ...base,
    totalRounds: 6,
    currentRound: 6,
    elimPhase: "elimination",
    players: base.players.map((player, index) => ({ ...player, points: index === 0 ? 99 : 0, wins: 99, draws: 99, losses: 99 })),
    rounds: [...base.rounds, { number: 6, status: "completed", games }],
  };
}

afterEach(cleanup);

describe("Swiss qualification mobile flex and data layout contract", () => {
  it.each([false, true])("keeps header/footer unshrunk, only body vertically scrollable, and seed identities readable (dark=%s)", isDark => {
    const state = { ...largeEventSwissFixture(100), elimCutoff: 64, tournamentName: "A long tournament title that must wrap without colliding with the close action" };
    render(<SwissPhaseSummaryModal state={state} isDark={isDark} onCancel={() => {}} />);
    const dialog = screen.getByRole("dialog");
    const overlay = dialog.parentElement!;
    const header = dialog.querySelector("header")!;
    const footer = dialog.querySelector("footer")!;
    const content = header.nextElementSibling!;
    expect(overlay.className.split(" ")).toEqual(expect.arrayContaining(["z-[10000]", "h-dvh"]));
    expect(source("client/src/components/MinimalTournamentNav.tsx")).toContain("z-[9999]");
    // jsdom's CSS parser drops max()/env() padding, so verify that part of the
    // production source contract rather than claiming browser geometry coverage.
    const modalSource = source("client/src/components/SwissPhaseSummaryModal.tsx");
    for (const inset of ["top", "bottom", "left", "right"]) {
      expect(modalSource).toContain(`max(0.75rem, env(safe-area-inset-${inset}, 0px))`);
    }
    expect(modalSource).toContain('maxHeight: "min(90dvh, calc(100dvh - max(0.75rem, env(safe-area-inset-top, 0px)) - max(0.75rem, env(safe-area-inset-bottom, 0px))))"');
    for (const element of [header, footer]) expect(element.className.split(" ")).toContain("shrink-0");
    expect(content.className.split(" ")).toEqual(expect.arrayContaining(["min-h-0", "flex-1", "overflow-y-auto"]));
    expect(screen.getByRole("button", { name: "Publish bracket" }).closest("footer")).toBe(footer);
    const region = screen.getByRole("region", { name: "Eligible Swiss ranking and exact bracket seeds" });
    expect(region.tabIndex).toBe(0);
    expect(region.className).toContain("overflow-x-auto");
    const table = within(region).getByRole("table");
    expect(table.className).toContain("min-w-[36rem]");
    expect(within(table).getAllByRole("columnheader").map(cell => cell.textContent)).toEqual(["Seed", "Player", "Pts", "Bch", "Bch1", "SB", "Rating"]);
    const rows = table.querySelectorAll<HTMLTableRowElement>("tr[data-player-id]");
    expect(rows).toHaveLength(100);
    expect(table.querySelectorAll("tr[data-seed]")).toHaveLength(64);
    expect(Array.from(rows).slice(0, 64).map(row => row.dataset.seed)).toEqual(Array.from({ length: 64 }, (_, index) => String(index + 1)));
    expect(rows[0].cells[1].className).toContain("min-w-40");
    expect(rows[0].cells[1].querySelector("span")!.className).toContain("break-words");
  });
});

describe("Director Home official completion banner integration", () => {
  it.each([false, true])("displays actual champion, runner-up and consolation winner with game statistics (dark=%s)", isDark => {
    const state = finalFixture();
    renderCompletionBanner(state, isDark);
    const banner = screen.getByTestId("tournament-completion-banner");
    const podium = within(banner).getAllByRole("button", { name: /^Edit / }).map(button => button.getAttribute("aria-label"));
    expect(podium).toEqual(["Edit Test Player 16", "Edit Test Player 15", "Edit Test Player 13"]);
    expect(banner.textContent).not.toContain("99W");
    expect(banner.textContent).not.toContain("99D");
    expect(banner.textContent).not.toContain("99L");
  });

  it("does not invent a bronze medal for a resolved legacy final without consolation", () => {
    renderCompletionBanner(finalFixture(false));
    expect(within(screen.getByTestId("tournament-completion-banner")).getAllByRole("button", { name: /^Edit / })).toHaveLength(2);
  });

  it.each(["pending", "review_required"] as const)("does not celebrate stored official status %s", status => {
    const state = finalFixture();
    state.officialResults = { status, placements: [], reason: "Review needed" };
    renderCompletionBanner(state);
    expect(screen.queryByTestId("tournament-completion-banner")).toBeNull();
  });

  it("does not celebrate a recorded consolation draw without advancing-player resolution", () => {
    const state = finalFixture();
    state.rounds.at(-1)!.games[1].result = "½-½";
    renderCompletionBanner(state);
    expect(screen.queryByTestId("tournament-completion-banner")).toBeNull();
  });

  it("retains the existing cached-score podium behavior for non-elimination formats", () => {
    const state = { ...finalFixture(), format: "swiss" as const };
    renderCompletionBanner(state);
    const buttons = within(screen.getByTestId("tournament-completion-banner")).getAllByRole("button", { name: /^Edit / });
    expect(buttons[0].getAttribute("aria-label")).toBe("Edit Test Player 1");
  });
});

describe("Report performance and participant copy integration contracts", () => {
  it("passes authoritative state into the live projection without contaminating demo or Quads", () => {
    const report = source("client/src/pages/Report.tsx");
    expect(report).toContain("computeAllPerformances(players, rounds, isDemo ? undefined : rawState ?? undefined)");
    expect(report).toContain("computeQuadSectionPerformances(players, rounds, quadSections, rawState?.quadSettings)");
    expect(report).toContain("quadSectionPerfs.flatMap(s => s.performances)");
    expect(report).toContain('standings={!isDemo && rawState?.format === "swiss_elim" ? getOfficialTournamentStandings(rawState) : undefined}');
    const state = finalFixture();
    const performance = computeAllPerformances(state.players, state.rounds, state);
    expect(performance.slice(0, 3).map(row => [row.player.id, row.rank, row.badge])).toEqual([
      [state.players[15].id, 1, "champion"],
      [state.players[14].id, 2, "runner_up"],
      [state.players[12].id, 3, "third_place"],
    ]);
    expect(computeAllPerformances(state.players, state.rounds)[0].player.id).not.toBe(performance[0].player.id);
  });

  it("suppresses only the duplicated outside-cut metadata while preserving the status description", () => {
    const playerView = source("client/src/pages/PlayerView.tsx");
    expect(playerView).toContain('{next.description}</p>{next.kind !== "outside_cut" && <><p className="mt-3 text-sm">{next.qualificationSummary}');
    expect(playerView).toContain('qualificationExplanation={next?.qualificationExplanation}');
    expect(playerView).toContain('href={`/tournament/${tournamentId}`}>View bracket</Link>');
  });
});
