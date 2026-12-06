import type { Game, Round } from "./tournamentData";

/** Stored legacy order is preserved; new slots are stable regardless of board renumbering. */
export function getBracketDisplayRounds(rounds: Round[]): Round[] {
  return [...rounds].sort((a, b) => a.number - b.number).map(round => ({
    ...round,
    games: round.games.map((game, index) => ({ game, index })).sort((a, b) =>
      Number(Boolean(a.game.isThirdPlace)) - Number(Boolean(b.game.isThirdPlace))
      || (a.game.bracketSlot ?? a.index) - (b.game.bracketSlot ?? b.index)
      || a.index - b.index,
    ).map(entry => entry.game),
  }));
}

export function getChampionshipGame(rounds: Round[], expectedFinalRound: number): Game | undefined {
  const final = rounds.find(round => round.number === expectedFinalRound);
  const games = final?.games.filter(game => !game.isThirdPlace);
  return games?.length === 1 ? games[0] : undefined;
}
