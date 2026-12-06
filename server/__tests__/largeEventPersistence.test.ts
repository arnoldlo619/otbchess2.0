import { describe, expect, it } from "vitest";
import { getQualificationPreview, publishLargeEventBracket } from "../../client/src/lib/largeEvent";
import { computeAllPerformances } from "../../client/src/lib/performanceStats";
import type { DirectorState } from "../../client/src/lib/directorState";
import type { Game, Player } from "../../client/src/lib/tournamentData";
import { buildSnapshot } from "../publicSnapshot";
import { asDirectorState, officialCompletionPayload, prepareCompletedTournament, preserveTournamentHistory, isPublicationRetry, publicationResponse, validateBracketPublication, type PersistedTournament } from "../largeEventPersistence";

const persisted = (state: DirectorState) => state as unknown as PersistedTournament;
function field(): DirectorState {
  const players: Player[] = Array.from({ length: 8 }, (_, index) => ({ id: `p${index + 1}`, name: `Player ${index + 1}`, username: `p${index + 1}`, elo: 2400 - index * 100, country: "US", points: 0, wins: 0, draws: 0, losses: 0, buchholz: 0, colorHistory: [] }));
  const games: Game[] = players.slice(0, 4).map((player, index) => ({ id: `s${index}`, round: 1, board: index + 1, whiteId: player.id, blackId: players[7 - index].id, result: "1-0" }));
  return { tournamentId: "private-large-event", tournamentName: "Private fixture", players, rounds: [{ number: 1, status: "completed", games }], currentRound: 1, totalRounds: 1, swissRounds: 1, format: "swiss_elim", elimPhase: "cutoff", status: "in_progress", ratingType: "rapid", resultHistory: [] } as unknown as DirectorState;
}
function published(): DirectorState {
  const initial = field();
  const transition = publishLargeEventBracket(initial, getQualificationPreview(initial, 8), new Date("2026-12-06T12:00:00Z"));
  if (!transition.applied) throw new Error(transition.reason);
  return transition.state;
}
function finals(draw = false): DirectorState {
  const state = published();
  return { ...state, currentRound: 4, totalRounds: 4, rounds: [...state.rounds.slice(0, 1),
    { number: 2, status: "completed", games: state.rounds[1].games.map((game) => ({ ...game, result: "1-0" as const })) },
    { number: 3, status: "completed", games: [
      { id: "sf1", round: 3, board: 1, whiteId: "p1", blackId: "p4", result: "1-0", bracketSlot: 0 },
      { id: "sf2", round: 3, board: 2, whiteId: "p2", blackId: "p3", result: "1-0", bracketSlot: 1 },
    ] },
    { number: 4, status: "in_progress", games: [
      { id: "final", round: 4, board: 1, whiteId: "p1", blackId: "p2", result: draw ? "½-½" : "0-1", bracketSlot: 0, sourceGameIds: ["sf1", "sf2"] },
      { id: "third", round: 4, board: 2, whiteId: "p4", blackId: "p3", result: "0-1", isThirdPlace: true, sourceGameIds: ["sf1", "sf2"] },
    ] },
  ] };
}

describe("Large Event server commit contracts", () => {
  it("validates reviewed count and exact qualifier identities and rejects mismatches", () => {
    const state = published();
    expect(() => validateBracketPublication(persisted(field()), persisted(state))).not.toThrow();
    expect(publicationResponse(persisted(state))).toMatchObject({ committedCount: 8, playerIds: state.bracketPublication!.playerIds });
    const wrong = { ...state, elimPlayers: state.elimPlayers!.slice(1) };
    expect(() => validateBracketPublication(persisted(field()), persisted(wrong))).toThrow(/Committed cut/);
  });

  it("preserves an identical published commit for a lost-response retry, but not changed results", () => {
    const state = published();
    const later = structuredClone(state);
    later.bracketPublication!.publishedAt = "2026-12-06T12:10:00Z";
    expect(isPublicationRetry(persisted(state), persisted(later))).toBe(true);
    const retry = preserveTournamentHistory(persisted(state), persisted(structuredClone(state)));
    expect(retry).toEqual(state);
    const corrected = structuredClone(state);
    corrected.rounds[1].games[0].result = "0-1";
    expect(isPublicationRetry(persisted(state), persisted(corrected))).toBe(false);
    expect(preserveTournamentHistory(persisted(state), persisted(corrected))).not.toEqual(state);
    expect(() => preserveTournamentHistory(persisted(state), persisted({ ...state, bracketPublication: { ...state.bracketPublication!, cutoff: 4 } }))).toThrow(/committed/);
  });

  it("retains historic metadata and rejects deleting recorded players or games", () => {
    const state = finals();
    const older = structuredClone(state);
    delete older.bracketPublication;
    older.rounds[3].games.forEach((game) => { delete game.sourceGameIds; delete game.bracketSlot; delete game.isThirdPlace; });
    const preserved = asDirectorState(preserveTournamentHistory(persisted(state), persisted(older)));
    expect(preserved.bracketPublication).toEqual(state.bracketPublication);
    expect(preserved.rounds[3].games).toEqual(state.rounds[3].games);
    expect(() => preserveTournamentHistory(persisted(state), persisted({ ...state, players: state.players.slice(1) }))).toThrow(/Recorded players/);
    expect(() => preserveTournamentHistory(persisted(state), persisted({ ...state, rounds: state.rounds.slice(0, 2) }))).toThrow(/recorded game|Published bracket paths/);
  });

  it("requires director review rather than replacing a legacy published bracket", () => {
    const legacy = published();
    delete legacy.bracketPublication;
    expect(() => preserveTournamentHistory(persisted(legacy), persisted(published()))).toThrow(/Legacy bracket/);
  });

  it("blocks a drawn final, then freezes the selected winner without changing the score", () => {
    const drawn = finals(true);
    expect(() => prepareCompletedTournament(persisted(drawn), persisted(drawn))).toThrow(/Tiebreak required/);
    drawn.rounds[3].games[0] = { ...drawn.rounds[3].games[0], advancingPlayerId: "p2", advancementReason: "Playoff won", advancementResolvedAt: "2026-12-06T12:30:00Z" };
    const completed = asDirectorState(prepareCompletedTournament(persisted(drawn), persisted(drawn)));
    expect(completed.rounds[3].games[0].result).toBe("½-½");
    expect(completed.officialResults?.placements).toEqual([{ playerId: "p2", place: 1 }, { playerId: "p1", place: 2 }, { playerId: "p3", place: 3 }, { playerId: "p4", place: 4 }]);
    const changed = structuredClone(completed);
    changed.rounds[3].games[0].result = "1-0";
    expect(() => preserveTournamentHistory(persisted(completed), persisted(changed))).toThrow(/Published results/);
  });

  it("projects the upset champion and consolation third place into every non-UI outlet", () => {
    const state = asDirectorState(prepareCompletedTournament(persisted(finals()), persisted(finals())));
    const payload = officialCompletionPayload(persisted(state));
    expect(payload.championName).toBe("Player 2");
    expect(payload.podium.map((entry) => entry.playerId)).toEqual(["p2", "p1", "p3"]);
    const snapshot = buildSnapshot({ ...state, venue: "Private", date: "2026-12-06", updatedAt: "2026-12-06T12:30:00Z" } as unknown as Parameters<typeof buildSnapshot>[0]);
    expect(snapshot.standings.slice(0, 3).map((row) => row.playerId)).toEqual(["p2", "p1", "p3"]);
    expect(snapshot.qualificationStandings?.[0].playerId).toBe("p1");
    const report = computeAllPerformances(state.players, state.rounds, state);
    expect(report.slice(0, 3).map((entry) => [entry.player.id, entry.badge])).toEqual([["p2", "champion"], ["p1", "runner_up"], ["p3", "third_place"]]);
  });
});

describe("legacy podium and bracket slot safeguards", () => {
  it("does not manufacture an official bronze when no consolation was recorded", () => {
    const state = finals();
    state.rounds[3].games = state.rounds[3].games.filter((game) => !game.isThirdPlace);
    delete state.bracketPublication;
    const completed = prepareCompletedTournament(persisted(state), persisted(state));
    expect(officialCompletionPayload(completed).podium.map((row) => row.rank)).toEqual([1, 2]);
    const reports = computeAllPerformances(state.players, state.rounds, asDirectorState(completed));
    expect(reports.filter(report => report.badge === "third_place")).toHaveLength(0);
    expect(reports.filter(report => report.badge === "champion").map(report => report.player.id)).toEqual(["p2"]);
  });
  it("does not award report podium badges while a final tiebreak is unresolved", () => {
    const state = finals(true);
    const reports = computeAllPerformances(state.players, state.rounds, state);
    expect(reports.some(report => ["champion", "runner_up", "third_place"].includes(report.badge))).toBe(false);
  });
  it("rejects a bracket that preserves all IDs but changes reviewed seed opponents", () => {
    const state = published();
    [state.rounds[1].games[0].blackId, state.rounds[1].games[1].blackId] = [state.rounds[1].games[1].blackId, state.rounds[1].games[0].blackId];
    expect(() => validateBracketPublication(persisted(field()), persisted(state))).toThrow(/seed layout/);
  });
  it("does not silently resolve a legacy drawn match with downstream history", () => {
    const state = finals();
    delete state.bracketPublication;
    state.rounds[2].games[0].result = "½-½";
    expect(() => prepareCompletedTournament(persisted(state), persisted(state))).toThrow(/Legacy downstream/);
  });
});
