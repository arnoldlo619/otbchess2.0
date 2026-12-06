// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { largeEventSwissFixture } from "./fixtures/large-event-audit";
import {
  getQualificationPreview,
  publishLargeEventBracket,
  getLargeEventOfficialResults,
  getOfficialTournamentStandings,
  getLargeEventPlayerStatus,
  resolveLargeEventTiebreak,
  compareQualificationRows,
} from "../client/src/lib/largeEvent";
import {
  computeStandings,
  generateEliminationNextRound,
  generateThirdPlaceGame,
} from "../client/src/lib/swiss";
import {
  applyPreviousRoundCorrection,
  type DirectorState,
} from "../client/src/lib/directorState";
import type { Result } from "../client/src/lib/tournamentData";

function publish(count = 16, cut = 8): DirectorState {
  const state = largeEventSwissFixture(count);
  const preview = getQualificationPreview(state, cut);
  expect(preview.valid, preview.reason).toBe(true);
  const result = publishLargeEventBracket(state, preview);
  expect(result.applied).toBe(true);
  return result.state;
}
function progress(state: DirectorState, upsetFinal = false): DirectorState {
  const current = state.rounds.find(
    round => round.number === state.currentRound
  )!;
  const seeds = state.bracketPublication!.playerIds;
  const games = current.games.map(game => ({
    ...game,
    result: (seeds.indexOf(game.whiteId) < seeds.indexOf(game.blackId) !==
    upsetFinal
      ? "1-0"
      : "0-1") as Result,
  }));
  const rounds = state.rounds.map(round =>
    round.number === current.number
      ? { ...round, status: "completed" as const, games }
      : round
  );
  const nextGames = generateEliminationNextRound(
    games,
    state.players,
    current.number + 1
  );
  if (!nextGames.length) return { ...state, rounds };
  if (games.length === 2 && nextGames.length === 1) {
    const third = generateThirdPlaceGame(
      games,
      state.players,
      current.number + 1
    );
    if (third) nextGames.push(third);
  }
  return {
    ...state,
    rounds: [
      ...rounds,
      { number: current.number + 1, status: "in_progress", games: nextGames },
    ],
    currentRound: current.number + 1,
  };
}

describe("Large Event reviewed qualification publication", () => {
  it.each([8, 31, 64, 100])(
    "retains five Swiss rounds and exact cut IDs for %i players",
    count => {
      const state = largeEventSwissFixture(count);
      const cut = count === 100 ? 64 : count === 64 ? 64 : 8;
      const preview = getQualificationPreview(state, cut);
      const result = publishLargeEventBracket(state, preview);
      expect(result.applied, !result.applied ? result.reason : "").toBe(true);
      expect(result.state.swissRounds).toBe(5);
      expect(result.state.totalRounds).toBe(5 + Math.log2(cut));
      expect(result.state.bracketPublication!.playerIds).toEqual(
        preview.playerIds
      );
      expect(result.state.elimPlayers!.map(player => player.id)).toEqual(
        preview.playerIds
      );
      expect(
        result.state.rounds
          .at(-1)!
          .games.flatMap(game => [game.whiteId, game.blackId])
          .sort()
      ).toEqual([...preview.playerIds].sort());
    }
  );
  it("surfaces conflicting legacy three/five counts without rewriting competition history", () => {
    const state = {
      ...largeEventSwissFixture(16, 3),
      swissRounds: 3,
      totalRounds: 5,
    };
    const before = JSON.stringify(state);
    const preview = getQualificationPreview(state, 8);
    expect(preview.valid).toBe(false);
    expect(preview.reason).toMatch(
      /Saved setup lists 5 Swiss rounds.*set to 3/
    );
    expect(publishLargeEventBracket(state, preview).applied).toBe(false);
    expect(JSON.stringify(state)).toBe(before);
  });
  it("does not publish after only three of the five qualification rounds", () => {
    const state = largeEventSwissFixture(16, 3);
    const preview = getQualificationPreview(state, 8);
    expect(preview.valid).toBe(false);
    expect(publishLargeEventBracket(state, preview).applied).toBe(false);
  });
  it("requires revised confirmation after a withdrawal without deleting Swiss history", () => {
    const state = largeEventSwissFixture();
    const preview = getQualificationPreview(state, 8);
    const withdrawn = {
      ...state,
      players: state.players.map(player =>
        player.id === preview.playerIds[0]
          ? { ...player, withdrawn: true }
          : player
      ),
    };
    const stale = publishLargeEventBracket(withdrawn, preview);
    expect(stale.applied).toBe(false);
    expect(!stale.applied && stale.reason).toMatch(/changed/);
    const revised = getQualificationPreview(withdrawn, 8);
    expect(revised.playerIds).not.toContain(preview.playerIds[0]);
    const committed = publishLargeEventBracket(withdrawn, revised);
    expect(committed.applied).toBe(true);
    expect(committed.state.rounds.slice(0, 5)).toEqual(state.rounds);
  });
  it("invalidates a preview after a Swiss correction", () => {
    const state = largeEventSwissFixture();
    const preview = getQualificationPreview(state, 8);
    const corrected = {
      ...state,
      rounds: state.rounds.map(round =>
        round.number === 5
          ? {
              ...round,
              games: round.games.map((game, index) =>
                index === 0 ? { ...game, result: "½-½" as Result } : game
              ),
            }
          : round
      ),
    };
    expect(publishLargeEventBracket(corrected, preview).applied).toBe(false);
  });
  it("publishes once and treats an identical retry as the same committed bracket", () => {
    const state = largeEventSwissFixture();
    const preview = getQualificationPreview(state, 8);
    const result = publishLargeEventBracket(state, preview);
    const retry = publishLargeEventBracket(result.state, preview);
    expect(retry.applied).toBe(true);
    expect(retry.applied && retry.alreadyCommitted).toBe(true);
    expect(retry.state).toBe(result.state);
    expect(retry.state.rounds).toHaveLength(6);
  });
  it("discloses all-criteria ties and requires a recorded director resolution, not list order", () => {
    const state = largeEventSwissFixture(16);
    const tied = {
      ...state,
      players: state.players.map(player => ({
        ...player,
        elo: 1200,
        pairingRating: 1200,
      })),
      rounds: state.rounds.map(round => ({
        ...round,
        games: round.games.map(game => ({ ...game, result: "½-½" as Result })),
      })),
    };
    const preview = getQualificationPreview(tied, 8);
    expect(preview.requiresResolution).toBe(true);
    expect(preview.explanation).toMatch(/All implemented comparisons tie/);
    expect(publishLargeEventBracket(tied, preview).applied).toBe(false);
    const resolved = getQualificationPreview(tied, 8, {
      playerIds: preview.standings.map(row => row.player.id).reverse(),
      reason: "Director-confirmed playoff order",
    });
    expect(resolved.valid).toBe(true);
    expect(publishLargeEventBracket(tied, resolved).applied).toBe(true);
  });
  it("does not allow a director resolution to override a non-tied competitive ranking", () => {
    const state = largeEventSwissFixture();
    const preview = getQualificationPreview(state, 8);
    expect(
      getQualificationPreview(state, 8, {
        playerIds: preview.standings.map(row => row.player.id).reverse(),
        reason: "Prefer another player",
      }).valid
    ).toBe(false);
  });
  it("uses exactly the engine ranking comparator", () => {
    const state = largeEventSwissFixture(100);
    const rows = computeStandings(state.players, state.rounds);
    expect(
      [...rows].sort(compareQualificationRows).map(row => row.player.id)
    ).toEqual(rows.map(row => row.player.id));
    expect(getQualificationPreview(state, 64).explanation).toMatch(
      /qualifies ahead|All implemented/
    );
  });
});

describe("Large Event resolved podium and participant status", () => {
  it("retains a drawn final, blocks final results, then publishes the selected upset champion", () => {
    let state = progress(progress(publish()));
    const finalRound = state.rounds.at(-1)!;
    const final = finalRound.games.find(game => !game.isThirdPlace)!;
    state = {
      ...state,
      rounds: state.rounds.map(round =>
        round.number === finalRound.number
          ? {
              ...round,
              games: round.games.map(game => ({
                ...game,
                result: game.isThirdPlace
                  ? ("1-0" as Result)
                  : ("½-½" as Result),
              })),
            }
          : round
      ),
    };
    expect(getLargeEventOfficialResults(state).status).toBe("pending");
    const resolved = resolveLargeEventTiebreak(
      state,
      final.id,
      final.blackId,
      "Rapid playoff won by Black",
      { id: "qa-host", displayName: "QA Director" }
    );
    expect(resolved.applied).toBe(true);
    expect(
      resolved.state.rounds.at(-1)!.games.find(game => game.id === final.id)!
        .result
    ).toBe("½-½");
    const official = getLargeEventOfficialResults(resolved.state);
    expect(official.status).toBe("resolved");
    expect(official.placements[0]).toEqual({
      playerId: final.blackId,
      place: 1,
    });
    expect(getOfficialTournamentStandings(resolved.state)[0].player.id).toBe(
      final.blackId
    );
  });
  it("blocks an unresolved consolation game too", () => {
    let state = progress(progress(publish()));
    state = {
      ...state,
      rounds: state.rounds.map(round =>
        round.number === state.currentRound
          ? {
              ...round,
              games: round.games.map(game => ({
                ...game,
                result: game.isThirdPlace
                  ? ("½-½" as Result)
                  : ("1-0" as Result),
              })),
            }
          : round
      ),
    };
    expect(getLargeEventOfficialResults(state).status).toBe("pending");
    const third = state.rounds.at(-1)!.games.find(game => game.isThirdPlace)!;
    const resolved = resolveLargeEventTiebreak(
      state,
      third.id,
      third.blackId,
      "Consolation playoff",
      { id: "qa-host", displayName: "QA Director" }
    );
    expect(
      getLargeEventOfficialResults(resolved.state).placements[2].playerId
    ).toBe(third.blackId);
  });
  it("distinguishes last qualifier from first eligible player outside the cut", () => {
    const state = publish();
    const ids = getQualificationPreview(
      largeEventSwissFixture(),
      8
    ).standings.map(row => row.player.id);
    const qualifier = state.players.find(player => player.id === ids[7])!;
    const outside = state.players.find(player => player.id === ids[8])!;
    expect(getLargeEventPlayerStatus(state, qualifier).kind).toBe("assigned");
    expect(getLargeEventPlayerStatus(state, outside).kind).toBe("outside_cut");
    expect(getLargeEventPlayerStatus(state, outside).description).toMatch(
      /Swiss finish #9 · Top 8/
    );
  });
  it("gives the semifinal loser their actual third-place assignment", () => {
    const state = progress(progress(publish()));
    const third = state.rounds.at(-1)!.games.find(game => game.isThirdPlace)!;
    expect(
      getLargeEventPlayerStatus(
        state,
        state.players.find(player => player.id === third.whiteId)!
      ).kind
    ).toBe("third_place");
  });
  it("uses existing correction safeguards rather than changing a published qualifying field", () => {
    const state = publish();
    const game = state.rounds[4].games[0];
    const outcome = applyPreviousRoundCorrection(state, { [game.id]: "½-½" });
    expect(outcome.applied).toBe(false);
    expect(!outcome.applied && outcome.reason).toMatch(
      /Qualification is already published/
    );
  });
  it("requires review of an unresolved historical draw with existing downstream play", () => {
    let state = progress(progress(progress(publish())));
    state = {
      ...state,
      rounds: state.rounds.map(round =>
        round.number === 6
          ? {
              ...round,
              games: round.games.map((game, index) =>
                index === 0 ? { ...game, result: "½-½" as Result } : game
              ),
            }
          : round
      ),
    };
    const result = getLargeEventOfficialResults(state);
    expect(result.status).toBe("review_required");
    expect(result.reason).toMatch(/historical knockout draw/);
  });
  it("preserves a legacy bracket with decisive results and does not regenerate its paths", () => {
    const state = progress(progress(progress(publish())));
    const legacy = {
      ...state,
      bracketPublication: undefined,
      rounds: state.rounds.map(round => ({
        ...round,
        games: round.games.map(game => {
          const legacy = { ...game };
          delete legacy.bracketSlot;
          delete legacy.sourceGameIds;
          return legacy;
        }),
      })),
    };
    expect(getLargeEventOfficialResults(legacy).status).toBe("resolved");
    expect(
      publishLargeEventBracket(
        legacy,
        getQualificationPreview(largeEventSwissFixture(), 8)
      ).applied
    ).toBe(false);
    expect(legacy.rounds).toEqual(
      state.rounds.map(round => ({
        ...round,
        games: round.games.map(game => {
          const legacy = { ...game };
          delete legacy.bracketSlot;
          delete legacy.sourceGameIds;
          return legacy;
        }),
      }))
    );
  });
});
