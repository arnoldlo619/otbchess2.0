import { describe, expect, it } from "vitest";
import {
  applyResultToPlayers,
  computeStandings,
  elimRoundsNeeded,
  generateEliminationFirstRound,
  generateEliminationNextRound,
  generateSwissPairings,
  generateThirdPlaceGame,
  getAdvancingPlayerId,
  getEliminationLoserId,
  getSwissCutoffPlayers,
  isEliminationGameResolved,
  suggestElimCutoff,
} from "@/lib/swiss";
import type { Game, Player, Result, Round } from "@/lib/tournamentData";

function makePlayers(count: number): Player[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `p${index + 1}`,
    name: `Seed ${index + 1}`,
    username: `seed${index + 1}`,
    elo: 2500 - index,
    country: "US",
    points: 0,
    wins: 0,
    draws: 0,
    losses: 0,
    buchholz: 0,
    colorHistory: [],
  }));
}

function makeGame(overrides: Partial<Game> = {}): Game {
  return {
    id: "r6b1",
    round: 6,
    board: 1,
    whiteId: "p1",
    blackId: "p8",
    result: "*",
    ...overrides,
  };
}

function contestants(games: Game[]): string[][] {
  return games.map((game) => [game.whiteId, game.blackId]);
}

function favoritesWin(games: Game[]): Game[] {
  return games.map((game) => ({
    ...game,
    result: game.whiteId === "BYE" || game.blackId === "BYE"
      ? game.result
      : Number(game.whiteId.slice(1)) < Number(game.blackId.slice(1)) ? "1-0" : "0-1",
  }));
}

function reload<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

describe("Large Event balanced bracket slots", () => {
  it("seeds eight entrants 1–8, 4–5, 2–7, 3–6 without changing the committed seed list", () => {
    const players = makePlayers(8);
    const before = reload(players);
    const games = generateEliminationFirstRound(players, 6);
    expect(contestants(games)).toEqual([["p1", "p8"], ["p4", "p5"], ["p2", "p7"], ["p3", "p6"]]);
    expect(games.map((game) => game.bracketSlot)).toEqual([0, 1, 2, 3]);
    expect(games.map((game) => game.id)).toEqual(["r6b1", "r6b2", "r6b3", "r6b4"]);
    expect(games.map((game) => game.board)).toEqual([1, 2, 3, 4]);
    expect(games.every((game) => game.round === 6 && game.result === "*")).toBe(true);
    expect(players).toEqual(before);
    expect(generateEliminationFirstRound(reload(players), 6)).toEqual(games);
  });

  it("favorites meet 1–4 and 2–3 in semifinals, then 1–2 only in the final", () => {
    const players = makePlayers(8);
    const quarterfinals = favoritesWin(generateEliminationFirstRound(players, 6));
    const semifinals = generateEliminationNextRound(quarterfinals, players, 7);
    expect(contestants(semifinals)).toEqual([["p1", "p4"], ["p2", "p3"]]);
    expect(semifinals.map((game) => game.sourceGameIds)).toEqual([
      ["r6b1", "r6b2"], ["r6b3", "r6b4"],
    ]);
    expect(semifinals.map((game) => game.bracketSlot)).toEqual([0, 1]);
    const final = generateEliminationNextRound(favoritesWin(semifinals), players, 8);
    expect(contestants(final)).toEqual([["p1", "p2"]]);
    expect(final[0]).toMatchObject({ id: "r8b1", bracketSlot: 0, sourceGameIds: ["r7b1", "r7b2"] });
    expect(generateEliminationNextRound(favoritesWin(final), players, 9)).toEqual([]);
  });

  it("board renumbering and persisted array reordering do not change slot-based opponents or parents", () => {
    const players = makePlayers(8);
    const original = favoritesWin(generateEliminationFirstRound(players, 6));
    const changed = reload(original).map((game, index) => ({ ...game, board: 100 - index })).reverse();
    const before = reload(changed);
    expect(generateEliminationNextRound(changed, players, 7)).toEqual(
      generateEliminationNextRound(original, players, 7),
    );
    expect(changed).toEqual(before);
  });

  it("legacy records without slots use original array order, never board order, and retain their IDs", () => {
    const players = makePlayers(8);
    const legacy = [
      makeGame({ id: "legacy-a", board: 40, whiteId: "p1", blackId: "p8", result: "1-0" }),
      makeGame({ id: "legacy-b", board: 5, whiteId: "p2", blackId: "p7", result: "0-1" }),
      makeGame({ id: "legacy-c", board: 30, whiteId: "p3", blackId: "p6", result: "1-0" }),
      makeGame({ id: "legacy-d", board: 2, whiteId: "p4", blackId: "p5", result: "0-1" }),
    ];
    const before = reload(legacy);
    const next = generateEliminationNextRound(legacy, players, 7);
    expect(contestants(next)).toEqual([["p1", "p7"], ["p3", "p5"]]);
    expect(next.map((game) => game.sourceGameIds)).toEqual([["legacy-a", "legacy-b"], ["legacy-c", "legacy-d"]]);
    expect(legacy).toEqual(before);
  });

  it("uses each legacy game's original index as its fallback alongside explicit slots", () => {
    const players = makePlayers(8);
    const games = favoritesWin(generateEliminationFirstRound(players, 6));
    delete games[1].bracketSlot;
    delete games[3].bracketSlot;
    games.forEach((game, index) => { game.board = 4 - index; });
    expect(contestants(generateEliminationNextRound(games, players, 7))).toEqual([["p1", "p4"], ["p2", "p3"]]);
  });

  it.each([
    { attendance: 8, cut: 8, bracketSize: 8, byes: 0 },
    { attendance: 31, cut: 31, bracketSize: 32, byes: 1 },
    { attendance: 64, cut: 64, bracketSize: 64, byes: 0 },
    { attendance: 100, cut: 64, bracketSize: 64, byes: 0 },
  ])("preserves all $cut published IDs in a $attendance-player fixture and every favorite's path", ({ attendance, cut, bracketSize, byes }) => {
    const roster = makePlayers(attendance);
    const qualifiers = getSwissCutoffPlayers(computeStandings(roster, []), cut);
    expect(qualifiers.map((player) => player.id)).toEqual(roster.slice(0, cut).map((player) => player.id));
    if (attendance === 100) expect(suggestElimCutoff(attendance)).toBe(64);
    let games = generateEliminationFirstRound(qualifiers, 6);
    expect(games).toHaveLength(bracketSize / 2);
    expect(games.filter((game) => game.whiteId === "BYE" || game.blackId === "BYE")).toHaveLength(byes);
    const ids = games.flatMap((game) => [game.whiteId, game.blackId]).filter((id) => id !== "BYE");
    expect(new Set(ids).size).toBe(cut);
    expect([...ids].sort()).toEqual(qualifiers.map((player) => player.id).sort());
    if (byes) expect(games.find((game) => game.whiteId === "BYE")?.blackId).toBe("p1");
    let roundNumber = 6;
    let roundsPlayed = 1;
    while (games.length > 1) {
      const resolved = favoritesWin(games);
      const next = generateEliminationNextRound(reload(resolved).reverse(), roster, ++roundNumber);
      expect(next).toHaveLength(games.length / 2);
      expect(next.some((game) => game.whiteId === "BYE" || game.blackId === "BYE")).toBe(false);
      expect(next.map((game) => game.bracketSlot)).toEqual(next.map((_, index) => index));
      const parents = new Map(resolved.map((game) => [game.id, game]));
      for (const game of next) {
        expect(game.sourceGameIds).toHaveLength(2);
        expect(contestants([game])[0]).toEqual(game.sourceGameIds!.map((id) => getAdvancingPlayerId(parents.get(id)!)));
      }
      if (next.length === 2) expect(contestants(next)).toEqual([["p1", "p4"], ["p2", "p3"]]);
      games = next;
      roundsPlayed++;
    }
    expect(roundsPlayed).toBe(elimRoundsNeeded(bracketSize));
    expect(contestants(games)).toEqual([["p1", "p2"]]);
    expect(getAdvancingPlayerId(favoritesWin(games)[0])).toBe("p1");
  });
});

describe("Large Event advancement is separate from the recorded game score", () => {
  it.each([
    { result: "*" as Result, advance: "p1", winner: null, loser: null },
    { result: "1-0" as Result, advance: "p8", winner: "p1", loser: "p8" },
    { result: "0-1" as Result, advance: "p1", winner: "p8", loser: "p1" },
    { result: "½-½" as Result, advance: undefined, winner: null, loser: null },
    { result: "½-½" as Result, advance: "p4", winner: null, loser: null },
    { result: "½-½" as Result, advance: "BYE", winner: null, loser: null },
    { result: "½-½" as Result, advance: "p1", winner: "p1", loser: "p8" },
    { result: "½-½" as Result, advance: "p8", winner: "p8", loser: "p1" },
  ])("resolves result $result with explicit advance $advance as $winner", ({ result, advance, winner, loser }) => {
    const game = makeGame({ result, advancingPlayerId: advance });
    const before = reload(game);
    expect(getAdvancingPlayerId(game)).toBe(winner);
    expect(isEliminationGameResolved(game)).toBe(winner !== null);
    expect(getEliminationLoserId(game)).toBe(loser);
    expect(game).toEqual(before);
  });

  it.each(["1-0", "0-1", "½-½"] as Result[])("advances only the actual contestant in a %s BYE, even with a misleading resolution", (result) => {
    for (const sides of [{ whiteId: "BYE", blackId: "p1" }, { whiteId: "p1", blackId: "BYE" }]) {
      const game = makeGame({ ...sides, result, advancingPlayerId: "BYE" });
      expect(getAdvancingPlayerId(game)).toBe("p1");
      expect(isEliminationGameResolved(game)).toBe(true);
      expect(getEliminationLoserId(game)).toBeNull();
    }
  });

  it("does not resolve an undecided BYE or a malformed match", () => {
    for (const game of [
      makeGame({ whiteId: "BYE", result: "*", advancingPlayerId: "p8" }),
      makeGame({ whiteId: "BYE", blackId: "BYE", result: "1-0" }),
      makeGame({ whiteId: "p1", blackId: "p1", result: "1-0" }),
      makeGame({ whiteId: "", result: "0-1" }),
    ]) {
      expect(getAdvancingPlayerId(game)).toBeNull();
      expect(getEliminationLoserId(game)).toBeNull();
      expect(isEliminationGameResolved(game)).toBe(false);
    }
  });

  it.each(["p1", "p8"])("retains both drawn quarterfinal contestants through reload and advances only %s after resolution", (advancingPlayerId) => {
    const players = makePlayers(8);
    const quarterfinals = favoritesWin(generateEliminationFirstRound(players, 6));
    quarterfinals[0].result = "½-½";
    const unresolved = reload(quarterfinals);
    expect(generateEliminationNextRound(unresolved, players, 7)).toEqual([]);
    expect(contestants(unresolved)[0]).toEqual(["p1", "p8"]);
    expect(unresolved).toEqual(quarterfinals);
    unresolved[0] = {
      ...unresolved[0], advancingPlayerId,
      advancementReason: "Rapid playoff",
      advancementResolvedAt: "2026-12-06T11:00:00.000Z",
    };
    const resolved = reload(unresolved);
    const before = reload(resolved);
    const semifinals = generateEliminationNextRound(resolved, players, 7);
    expect(contestants(semifinals)).toEqual([[advancingPlayerId, "p4"], ["p2", "p3"]]);
    expect(semifinals[0].sourceGameIds).toEqual(["r6b1", "r6b2"]);
    expect(semifinals.some((game) => game.whiteId === "BYE" || game.blackId === "BYE")).toBe(false);
    expect(resolved).toEqual(before);
    expect(resolved[0].result).toBe("½-½");
    expect(contestants(resolved)[0]).toEqual(["p1", "p8"]);
    expect(generateEliminationNextRound(reload(resolved), players, 7)).toEqual(semifinals);
  });

  it.each(["*", "½-½"] as Result[])("blocks all dependent pairings when any one of four parents is %s", (result) => {
    const players = makePlayers(8);
    for (let index = 0; index < 4; index++) {
      const quarterfinals = favoritesWin(generateEliminationFirstRound(players, 6));
      quarterfinals[index].result = result;
      expect(generateEliminationNextRound(quarterfinals, players, 7)).toEqual([]);
    }
  });

  it("blocks unknown contestants even when the unknown player lost rather than advanced", () => {
    const players = makePlayers(8);
    const games = favoritesWin(generateEliminationFirstRound(players, 6));
    for (const missingId of ["p1", "p8"]) {
      expect(generateEliminationNextRound(games, players.filter((player) => player.id !== missingId), 7)).toEqual([]);
    }
    const unknownOpponent = reload(games);
    unknownOpponent[0].blackId = "missing-player";
    expect(generateEliminationNextRound(unknownOpponent, players, 7)).toEqual([]);
  });

  it("never fabricates a bye for an incomplete odd legacy parent field", () => {
    const players = makePlayers(8);
    const games = favoritesWin(generateEliminationFirstRound(players, 6));
    expect(generateEliminationNextRound(games.slice(0, 3), players, 7)).toEqual([]);
  });

  it("ignores unrelated unresolved consolation parents when generating the championship round", () => {
    const players = makePlayers(8);
    const semifinals = favoritesWin(generateEliminationNextRound(favoritesWin(generateEliminationFirstRound(players, 6)), players, 7));
    const consolation = makeGame({ id: "old-consolation", isThirdPlace: true, whiteId: "not-in-roster", result: "*" });
    expect(generateEliminationNextRound([consolation, ...semifinals], players, 8)).toEqual(
      generateEliminationNextRound(semifinals, players, 8),
    );
  });

  it("keeps generic Swiss draw scoring and standings unchanged by knockout advancement metadata", () => {
    const players = makePlayers(8);
    const pending = makeGame();
    const draw = makeGame({ result: "½-½", advancingPlayerId: "p8" });
    const updated = applyResultToPlayers(players, pending, draw.result);
    for (const id of ["p1", "p8"]) {
      expect(updated.find((player) => player.id === id)).toMatchObject({ points: 0.5, draws: 1, wins: 0, losses: 0 });
    }
    const rounds: Round[] = [{ number: 6, status: "completed", games: [draw] }];
    const standings = computeStandings(players, rounds);
    const plain = computeStandings(players, [{ ...rounds[0], games: [{ ...draw, advancingPlayerId: undefined }] }]);
    expect(standings).toEqual(plain);
    expect(standings.filter((row) => ["p1", "p8"].includes(row.player.id)).map((row) => row.points)).toEqual([0.5, 0.5]);
    expect(getAdvancingPlayerId(draw)).toBe("p8");
  });

  it("retains the odd-field Swiss bye and all 31 entrants in qualification standings", () => {
    const players = makePlayers(31);
    const games = generateSwissPairings(players, [], 1);
    const bye = games.filter((game) => game.whiteId === "BYE");
    expect(games).toHaveLength(16);
    expect(bye).toHaveLength(1);
    expect(bye[0]).toMatchObject({ blackId: "p31", result: "1-0" });
    expect(games.every((game) => game.bracketSlot === undefined && game.sourceGameIds === undefined)).toBe(true);
    const standings = computeStandings(players, [{ number: 1, status: "in_progress", games }]);
    expect(standings).toHaveLength(31);
    expect(standings.find((row) => row.player.id === "p31")?.points).toBe(1);
    const pairedIds = games.flatMap((game) => [game.whiteId, game.blackId]).filter((id) => id !== "BYE");
    expect(new Set(pairedIds).size).toBe(31);
  });
});

describe("Large Event final and consolation resolution", () => {
  function semifinalsFixture(): { players: Player[]; semifinals: Game[] } {
    const players = makePlayers(8);
    return {
      players,
      semifinals: generateEliminationNextRound(favoritesWin(generateEliminationFirstRound(players, 6)), players, 7),
    };
  }

  it("uses the resolved drawn semifinal's non-advancing contestant for stable third place", () => {
    const { players, semifinals } = semifinalsFixture();
    semifinals[0] = { ...semifinals[0], result: "½-½" };
    semifinals[1].result = "1-0";
    expect(generateThirdPlaceGame(reload(semifinals), players, 8)).toBeNull();
    expect(generateEliminationNextRound(semifinals, players, 8)).toEqual([]);
    semifinals[0].advancingPlayerId = "p4";
    const renumbered = reload(semifinals).map((game, index) => ({ ...game, board: 90 - index })).reverse();
    const before = reload(renumbered);
    const thirdPlace = generateThirdPlaceGame(renumbered, players, 8);
    expect(thirdPlace).toMatchObject({
      id: "r8b99", board: 99, bracketSlot: 1, sourceGameIds: ["r7b1", "r7b2"],
      isThirdPlace: true, whiteId: "p1", blackId: "p3", result: "*",
    });
    expect(contestants(generateEliminationNextRound(renumbered, players, 8))).toEqual([["p4", "p2"]]);
    expect(generateThirdPlaceGame(reload(renumbered), players, 8)).toEqual(thirdPlace);
    expect(renumbered).toEqual(before);
    expect(renumbered.find((game) => game.bracketSlot === 0)?.result).toBe("½-½");
  });

  it("keeps legacy semifinal parent order in the third-place game despite board renumbering", () => {
    const { players, semifinals } = semifinalsFixture();
    const legacy = favoritesWin(semifinals).map((game, index) => {
      const rest = { ...game };
      delete rest.bracketSlot;
      return { ...rest, id: `legacy-semifinal-${index}`, board: 80 - index };
    });
    expect(generateThirdPlaceGame(legacy, players, 8)).toMatchObject({
      whiteId: "p4", blackId: "p3", sourceGameIds: ["legacy-semifinal-0", "legacy-semifinal-1"],
    });
  });

  it("requires two resolved real semifinals and known contestants before generating consolation", () => {
    const { players, semifinals } = semifinalsFixture();
    const resolved = favoritesWin(semifinals);
    expect(generateThirdPlaceGame(resolved.slice(0, 1), players, 8)).toBeNull();
    expect(generateThirdPlaceGame([...resolved, resolved[0]], players, 8)).toBeNull();
    expect(generateThirdPlaceGame([{ ...resolved[0], advancingPlayerId: "p8", result: "½-½" }, resolved[1]], players, 8)).toBeNull();
    expect(generateThirdPlaceGame([{ ...resolved[0], whiteId: "BYE" }, resolved[1]], players, 8)).toBeNull();
    for (const missingId of ["p1", "p4"]) {
      expect(generateThirdPlaceGame(resolved, players.filter((player) => player.id !== missingId), 8)).toBeNull();
    }
    const priorConsolation = makeGame({ isThirdPlace: true });
    expect(generateThirdPlaceGame([priorConsolation, ...resolved], players, 8)).toEqual(generateThirdPlaceGame(resolved, players, 8));
  });

  it("leaves a drawn final and consolation unresolved until independent explicit advances survive reload", () => {
    const { players, semifinals } = semifinalsFixture();
    const resolvedSemis = favoritesWin(semifinals);
    const final = generateEliminationNextRound(resolvedSemis, players, 8)[0];
    const consolation = generateThirdPlaceGame(resolvedSemis, players, 8)!;
    const recorded: Game[] = [{ ...final, result: "½-½" }, { ...consolation, result: "½-½" }];
    expect(reload(recorded).every((game) => !isEliminationGameResolved(game))).toBe(true);
    expect(recorded.map(getAdvancingPlayerId)).toEqual([null, null]);
    expect(recorded.map(getEliminationLoserId)).toEqual([null, null]);
    recorded[0].advancingPlayerId = "p2";
    expect(isEliminationGameResolved(recorded[0])).toBe(true);
    expect(isEliminationGameResolved(recorded[1])).toBe(false);
    recorded[1].advancingPlayerId = "p3";
    const restored = reload(recorded);
    expect(restored.map(getAdvancingPlayerId)).toEqual(["p2", "p3"]);
    expect(restored.map(getEliminationLoserId)).toEqual(["p1", "p4"]);
    expect(restored.every(isEliminationGameResolved)).toBe(true);
    expect(restored.every((game) => game.result === "½-½")).toBe(true);
    expect(contestants(restored)).toEqual([["p1", "p2"], ["p4", "p3"]]);
    expect(generateEliminationNextRound(restored, players, 9)).toEqual([]);
  });

  it("uses a decisive championship upset rather than Swiss seed or stale advancement metadata", () => {
    const game = makeGame({ whiteId: "p1", blackId: "p2", result: "0-1", advancingPlayerId: "p1" });
    expect(getAdvancingPlayerId(game)).toBe("p2");
    expect(getEliminationLoserId(game)).toBe("p1");
  });
});
