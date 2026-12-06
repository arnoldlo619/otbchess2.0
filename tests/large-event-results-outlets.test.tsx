// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Route } from "wouter";
import PrintPage from "../client/src/pages/Print";
import CrossTable from "../client/src/components/CrossTable";
import {
  getLargeEventOfficialResults,
  getOfficialTournamentStandings,
  getQualificationPreview,
  publishLargeEventBracket,
} from "../client/src/lib/largeEvent";
import {
  generateEliminationNextRound,
  generateThirdPlaceGame,
} from "../client/src/lib/swiss";
import { largeEventSwissFixture } from "./fixtures/large-event-audit";

vi.mock("@/contexts/ThemeContext", () => ({
  useTheme: () => ({ theme: "light", toggleTheme: vi.fn() }),
}));
vi.mock("@/components/ThemeToggle", () => ({
  ThemeToggle: () => <span>Appearance</span>,
}));
vi.mock("@/components/NavLogo", () => ({ NavLogo: () => <span>OTB</span> }));
vi.mock("@/components/PlayerAvatar", () => ({
  PlayerAvatar: ({ name }: { name: string }) => <span aria-label={name} />,
}));

function completedFixture() {
  const initial = largeEventSwissFixture(8);
  const state = publishLargeEventBracket(
    initial,
    getQualificationPreview(initial, 8)
  ).state;
  const quarter = state.rounds.at(-1)!;
  quarter.games = quarter.games.map(game => ({
    ...game,
    result: "1-0" as const,
  }));
  quarter.status = "completed";
  const semi = generateEliminationNextRound(
    quarter.games,
    state.players,
    7
  ).map(game => ({ ...game, result: "1-0" as const }));
  state.rounds.push({ number: 7, status: "completed", games: semi });
  const final = generateEliminationNextRound(semi, state.players, 8);
  const third = generateThirdPlaceGame(semi, state.players, 8)!;
  state.rounds.push({
    number: 8,
    status: "completed",
    games: [...final, third].map(game => ({
      ...game,
      result: "½-½" as const,
      advancingPlayerId: game.blackId,
      advancementReason: "Private fixture playoff",
      advancementResolvedAt: "2026-12-06T12:00:00Z",
    })),
  });
  state.currentRound = 8;
  state.status = "completed";
  state.officialResults = getLargeEventOfficialResults(state);
  return state;
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  window.history.replaceState({}, "", "/");
});

describe("Large Event actual report/print outlet projection", () => {
  it("renders official cross-table order and recorded half-points rather than an inferred draw win", () => {
    const state = completedFixture();
    const standings = getOfficialTournamentStandings(state);
    render(
      <CrossTable
        players={state.players}
        rounds={state.rounds}
        standings={standings}
        tournamentName={state.tournamentName}
        isDark={false}
      />
    );
    const table = screen.getByRole("table", {
      name: "Player cross-table results",
    });
    const rows = table.querySelectorAll("tbody tr");
    expect(rows[0].textContent).toContain(standings[0].player.name);
    expect(rows[1].textContent).toContain(standings[1].player.name);
    expect(rows[2].textContent).toContain(standings[2].player.name);
    expect(within(table).getAllByText("½").length).toBeGreaterThan(0);
    expect(
      rows[0].querySelectorAll("td")[state.players.length].textContent
    ).toBe(String(standings[0].points));
  });
  it("restores a fresh-device public print bracket using the saved Swiss boundary and official standings", async () => {
    const state = completedFixture();
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              ...state,
              venue: "Private fixture",
              date: "2026-12-06",
            }),
            { status: 200 }
          )
      )
    );
    window.history.replaceState(
      {},
      "",
      `/tournament/${state.tournamentId}/print`
    );
    render(
      <Route path="/tournament/:id/print">
        <PrintPage />
      </Route>
    );
    const bracket = await screen.findByRole("button", { name: /Bracket/ });
    fireEvent.click(bracket);
    await waitFor(() =>
      expect(screen.getByText("Quarterfinals", { exact: false })).toBeTruthy()
    );
    expect(
      localStorage.getItem(`otb-director-state-v3-${state.tournamentId}`)
    ).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Standings/ }));
    const table = screen.getByRole("table", { name: "Tournament standings" });
    const rows = table.querySelectorAll("tbody tr");
    const officialRows = getOfficialTournamentStandings(state);
    for (let index = 0; index < 3; index++)
      expect(rows[index].textContent).toContain(
        officialRows[index].player.name
      );
    expect(
      screen.getByText(/Official final and consolation placements/)
    ).toBeTruthy();
  });
});
