// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { SwissPhaseSummaryModal } from "../client/src/components/SwissPhaseSummaryModal";
import { TiebreakResolutionControl } from "../client/src/components/TiebreakResolutionControl";
import { PublicBracketView } from "../client/src/components/PublicBracketView";
import { BracketPrintSection } from "../client/src/components/BracketPrintSection";
import { getBracketDisplayRounds } from "../client/src/lib/bracketDisplay";
import { getQualificationPreview, publishLargeEventBracket } from "../client/src/lib/largeEvent";
import { largeEventSwissFixture } from "./fixtures/large-event-audit";
import type { Game, Result } from "../client/src/lib/tournamentData";

vi.mock("../client/src/components/PlayerAvatar", () => ({ PlayerAvatar: () => <span aria-hidden="true" /> }));

afterEach(cleanup);
function published() {
  const state = largeEventSwissFixture(16);
  return publishLargeEventBracket(state, getQualificationPreview(state, 8)).state;
}

describe("Large Event reviewed field screens", () => {
  it.each([false, true])("publishes the selected cutoff and exact rendered IDs in theme dark=%s", async isDark => {
    const state = largeEventSwissFixture(16);
    const confirm = vi.fn(async () => ({ applied: true }));
    const { container } = render(<SwissPhaseSummaryModal state={state} isDark={isDark} onConfirm={confirm} onCancel={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Top 8" }));
    expect(screen.getByRole("button", { name: "Top 8" }).getAttribute("aria-pressed")).toBe("true");
    const ids = Array.from(container.querySelectorAll("tr[data-seed]")).map(row => row.getAttribute("data-player-id"));
    fireEvent.click(screen.getByRole("button", { name: "Publish bracket" }));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(confirm.mock.calls[0][0].playerIds).toEqual(ids);
    expect(confirm.mock.calls[0][0].cutoff).toBe(8);
    expect(screen.getByText(/Ranking: points → Buchholz → Buchholz Cut 1 → Sonneborn–Berger → effective rating/)).toBeTruthy();
  });
  it("retains the reviewed field after publication failure and permits retry", async () => {
    const confirm = vi.fn(async () => ({ applied: false, reason: "Offline: retry publication" }));
    render(<SwissPhaseSummaryModal state={largeEventSwissFixture(16)} isDark onConfirm={confirm} onCancel={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Publish bracket" }));
    await screen.findByRole("alert");
    expect(screen.getByRole("alert").textContent).toContain("Offline");
    expect(screen.getByRole("button", { name: "Publish bracket" }).hasAttribute("disabled")).toBe(false);
  });
  it("withdrawal revises eligible IDs and requires another review before confirming", async () => {
    const state = largeEventSwissFixture(16);
    const confirm = vi.fn(async () => ({ applied: true }));
    const props = { isDark: false, onConfirm: confirm, onCancel: () => {} };
    const { rerender, container } = render(<SwissPhaseSummaryModal state={state} {...props} />);
    const withdrawnId = getQualificationPreview(state, 16).playerIds[0];
    rerender(<SwissPhaseSummaryModal state={{ ...state, players: state.players.map(player => player.id === withdrawnId ? { ...player, withdrawn: true } : player) }} {...props} />);
    expect(screen.getByRole("alert").textContent).toContain("field changed");
    expect(container.querySelector(`tr[data-player-id="${withdrawnId}"]`)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Review revised field" }));
    expect(confirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Publish bracket" }));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(confirm.mock.calls[0][0].playerIds).not.toContain(withdrawnId);
  });
  it("requires explicit reason and only allows reordering all-criteria ties", async () => {
    const base = largeEventSwissFixture(16);
    const state = { ...base, players: base.players.map(player => ({ ...player, elo: 1200, pairingRating: 1200 })), rounds: base.rounds.map(round => ({ ...round, games: round.games.map(game => ({ ...game, result: "½-½" as Result })) })) };
    const confirm = vi.fn(async () => ({ applied: true }));
    render(<SwissPhaseSummaryModal state={state} isDark onConfirm={confirm} onCancel={() => {}} />);
    expect(screen.getByRole("button", { name: "Publish bracket" }).hasAttribute("disabled")).toBe(true);
    const preview = getQualificationPreview(state, 16);
    fireEvent.click(screen.getByRole("button", { name: `Move ${preview.standings[0].player.name} down within tie` }));
    fireEvent.change(screen.getByLabelText("Playoff or ruling reason (required)"), { target: { value: "Recorded playoff order confirmed by director" } });
    fireEvent.click(screen.getByRole("button", { name: "Publish bracket" }));
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1));
    expect(confirm.mock.calls[0][0].resolution.reason).toContain("playoff");
    expect(confirm.mock.calls[0][0].playerIds[0]).toBe(preview.standings[1].player.id);
  });
});

describe("Large Event knockout draw and public/print screens", () => {
  it("director records advancement separately, with only the two drawn players and a ruling", async () => {
    const state = published();
    const game: Game = { ...state.rounds.at(-1)!.games[0], result: "½-½" };
    const resolve = vi.fn(async () => ({ applied: true }));
    render(<TiebreakResolutionControl game={game} players={state.players} isDark onResolve={resolve} />);
    expect(screen.getByText("Tiebreak required")).toBeTruthy();
    expect(within(screen.getByRole("combobox")).getAllByRole("option")).toHaveLength(3);
    expect(screen.getByRole("button", { name: "Record advancing player" }).hasAttribute("disabled")).toBe(true);
    fireEvent.change(screen.getByLabelText("Advancing player"), { target: { value: game.blackId } });
    fireEvent.change(screen.getByLabelText("Playoff or ruling reason"), { target: { value: "Black won the recorded playoff" } });
    fireEvent.click(screen.getByRole("button", { name: "Record advancing player" }));
    await waitFor(() => expect(resolve).toHaveBeenCalledWith(game.id, game.blackId, "Black won the recorded playoff"));
    expect(game.result).toBe("½-½");
  });
  it("participant view preserves both draw names and has no advancement controls", () => {
    const state = published();
    const rounds = state.rounds.map(round => round.number === state.currentRound ? { ...round, games: round.games.map((game, index) => index === 0 ? { ...game, result: "½-½" as Result } : game) } : round);
    render(<PublicBracketView rounds={rounds} players={state.players} elimPlayers={state.elimPlayers} currentRound={state.currentRound} elimStartRound={6} totalElimRounds={3} isDark />);
    expect(screen.getAllByText("Tiebreak required").length).toBeGreaterThan(0);
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByRole("button", { name: "Record advancing player" })).toBeNull();
  });
  it("renumbering boards does not reorder stable slots, and print has no premature champion", () => {
    const state = published();
    const first = state.rounds.at(-1)!;
    const renumbered = { ...first, games: first.games.map((game, index) => ({ ...game, board: 50 - index, result: "1-0" as Result })) };
    expect(getBracketDisplayRounds([renumbered])[0].games.map(game => game.id)).toEqual(first.games.map(game => game.id));
    render(<BracketPrintSection rounds={[renumbered]} players={state.players} isDark={false} elimStartRound={6} totalElimRounds={3} tournamentName="Private QA" />);
    expect(screen.queryByText(/Champion:/)).toBeNull();
  });
});


describe("identical official-result outlet safeguards", () => {
  it("print does not crown a champion while the third-place draw awaits resolution", () => {
    const state = largeEventSwissFixture(8);
    const finalGames: Game[] = [
      { id: "final", round: 8, board: 10, whiteId: state.players[0].id, blackId: state.players[1].id, result: "1-0", bracketSlot: 0 },
      { id: "third", round: 8, board: 1, whiteId: state.players[2].id, blackId: state.players[3].id, result: "½-½", bracketSlot: 1, isThirdPlace: true },
    ];
    render(<BracketPrintSection rounds={[{ number: 8, status: "in_progress", games: finalGames }]} players={state.players} isDark={false} elimStartRound={6} totalElimRounds={3} tournamentName="Private final" />);
    expect(screen.queryByText(/Champion:/)).toBeNull();
    expect(screen.getByText("Third-place game")).toBeTruthy();
    expect(screen.getByText(/Tiebreak required:/)).toBeTruthy();
    expect(screen.getByText("Final", { exact: true })).toBeTruthy();
    expect(screen.queryByText("Semifinals", { exact: true })).toBeNull();
  });
});
