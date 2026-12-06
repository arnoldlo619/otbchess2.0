import type { DirectorState } from "../../client/src/lib/directorState";
import type {
  Player,
  Round,
  Result,
} from "../../client/src/lib/tournamentData";
import {
  applyResultToPlayers,
  computeStandings,
  generateSwissPairings,
} from "../../client/src/lib/swiss";

export function largeEventPlayers(count: number): Player[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `qa-p${index + 1}`,
    name: `Test Player ${index + 1}`,
    username: `qa_player_${index + 1}`,
    elo: 2400 - index * 9,
    pairingRating: 2400 - index * 9,
    country: "US",
    points: 0,
    wins: 0,
    draws: 0,
    losses: 0,
    buchholz: 0,
    colorHistory: [],
  }));
}

/** Private synthetic competitors; never registered as real platform profiles. */
export function largeEventSwissFixture(
  count = 16,
  completedRounds = 5
): DirectorState {
  let players = largeEventPlayers(count);
  const rounds: Round[] = [];
  for (let number = 1; number <= completedRounds; number++) {
    const games = generateSwissPairings(players, rounds, number).map(game => {
      if (game.whiteId === "BYE" || game.blackId === "BYE") return game;
      const white = players.find(player => player.id === game.whiteId)!;
      const black = players.find(player => player.id === game.blackId)!;
      const result: Result =
        number === 2 && game.board % 3 === 0
          ? "½-½"
          : white.elo > black.elo
            ? "1-0"
            : "0-1";
      players = applyResultToPlayers(players, game, result);
      return { ...game, result };
    });
    rounds.push({ number, status: "completed", games });
    const standings = new Map(
      computeStandings(players, rounds).map(row => [row.player.id, row])
    );
    players = players.map(player => ({
      ...player,
      points: standings.get(player.id)!.points,
      buchholz: standings.get(player.id)!.buchholz,
    }));
  }
  return {
    tournamentId: `qa-private-large-${count}`,
    tournamentName: "Private QA Large Event",
    totalRounds: 5,
    swissRounds: 5,
    format: "swiss_elim",
    elimPhase: "swiss",
    elimCutoff: Math.min(8, count),
    players,
    rounds,
    currentRound: completedRounds,
    status: "in_progress",
    roundMinutes: 25,
  };
}
