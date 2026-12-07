// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { largeEventSwissFixture } from "./fixtures/large-event-audit";
import {
  getLargeEventOfficialResults,
  getLargeEventPlayerStatus,
  getOfficialTournamentStandings,
  getQualificationPreview,
  getSwissQualificationStandings,
  publishLargeEventBracket,
} from "../client/src/lib/largeEvent";
import type { DirectorState } from "../client/src/lib/directorState";
import { generateEliminationNextRound } from "../client/src/lib/swiss";
import {
  preserveTournamentHistory,
  validateBracketPublication,
  type PersistedTournament,
} from "../server/largeEventPersistence";

const asPersisted = (state: DirectorState) =>
  state as unknown as PersistedTournament;
const player = (state: DirectorState, id: string) =>
  state.players.find(candidate => candidate.id === id)!;

function reviewedTiedField() {
  const fixture = largeEventSwissFixture();
  const state: DirectorState = {
    ...fixture,
    players: fixture.players.map(candidate => ({
      ...candidate,
      elo: 1200,
      pairingRating: 1200,
      withdrawn: candidate.id === "qa-p1",
    })),
    rounds: fixture.rounds.map(round => ({
      ...round,
      games: round.games.map(game => ({ ...game, result: "½-½" })),
    })),
  };
  const order = getQualificationPreview(state, 8).standings.map(
    row => row.player.id
  );
  order.splice(order.indexOf("qa-p8"), 1);
  order.splice(8, 0, "qa-p8");
  const reason =
    "Rehearsal playoff: Player 10 qualifies; Player 8 finishes ninth";
  const preview = getQualificationPreview(state, 8, {
    playerIds: order,
    reason,
  });
  expect(preview.valid, preview.reason).toBe(true);
  const transition = publishLargeEventBracket(state, preview);
  expect(transition.applied).toBe(true);
  return { state, published: transition.state, preview, reason, order };
}

describe("Published qualification status", () => {
  it("shows the reviewed ninth-place outside finish and ruling after withdrawal, not the raw Swiss eighth", () => {
    const { state, published, reason, order } = reviewedTiedField();
    const reloaded: DirectorState = JSON.parse(JSON.stringify(published));
    const outside = getLargeEventPlayerStatus(
      reloaded,
      player(reloaded, "qa-p8")
    );
    expect(outside).toMatchObject({
      kind: "outside_cut",
      swissRank: 8,
      qualificationRank: 9,
      cutoff: 8,
    });
    expect(outside.description).toContain("Swiss finish #9 · Top 8 advance");
    expect(outside.description).toContain("published qualification order");
    expect(outside.description).toContain(`Director resolution: ${reason}`);
    expect(outside.description).not.toContain("Swiss finish #8");
    expect(reloaded.bracketPublication!.eligiblePlayerIds).toEqual(order);
    expect(reloaded.bracketPublication!.eligiblePlayerIds).not.toContain(
      "qa-p1"
    );
    expect(reloaded.rounds.slice(0, 5)).toEqual(state.rounds);
    expect(getSwissQualificationStandings(reloaded)).toEqual(
      getSwissQualificationStandings(state)
    );
    const qualified = getLargeEventPlayerStatus(
      reloaded,
      player(reloaded, "qa-p10")
    );
    expect(qualified).toMatchObject({
      kind: "assigned",
      qualificationRank: 8,
      swissRank: 10,
    });
    expect(qualified.qualificationSummary).toContain(
      "Swiss finish #8 · Top 8 advance"
    );
    expect(qualified.qualificationExplanation).toContain(reason);
    expect([qualified.game!.whiteId, qualified.game!.blackId]).toContain(
      "qa-p10"
    );
    expect(published.bracketPublication!.playerIds).toEqual(order.slice(0, 8));
    expect(
      published.rounds
        .at(-1)!
        .games.flatMap(game => [game.whiteId, game.blackId])
        .sort()
    ).toEqual(order.slice(0, 8).sort());
    const withdrawn = getLargeEventPlayerStatus(
      reloaded,
      player(reloaded, "qa-p1")
    );
    expect(withdrawn.kind).toBe("withdrawn");
    expect(withdrawn.qualificationRank).toBeUndefined();
    expect(withdrawn.qualificationSummary).not.toContain("Top 8 advance");
  });

  it("retains the whole reviewed outside order, including a reordering that does not change any qualifier", () => {
    const { state, order, reason } = reviewedTiedField();
    [order[10], order[14]] = [order[14], order[10]];
    const preview = getQualificationPreview(state, 8, {
      playerIds: order,
      reason,
    });
    const published = publishLargeEventBracket(state, preview).state;
    expect(published.bracketPublication!.eligiblePlayerIds).toEqual(order);
    const outside = getLargeEventPlayerStatus(
      published,
      player(published, order[10])
    );
    expect(outside.qualificationRank).toBe(11);
    expect(outside.description).toContain("Swiss finish #11");
    expect(published.rounds.slice(0, 5)).toEqual(state.rounds);
  });

  it("round-trips publication metadata through normal history preservation and rejects its replacement", () => {
    const { state, published, order, reason } = reviewedTiedField();
    expect(() =>
      validateBracketPublication(asPersisted(state), asPersisted(published))
    ).not.toThrow();
    const wire = JSON.parse(JSON.stringify(published)) as PersistedTournament;
    const olderClient = { ...wire };
    delete olderClient.bracketPublication;
    const retained = preserveTournamentHistory(wire, olderClient);
    expect(retained.bracketPublication).toMatchObject({
      eligiblePlayerIds: order,
      resolutionReason: reason,
    });
    const changed = {
      ...wire,
      bracketPublication: {
        ...published.bracketPublication!,
        eligiblePlayerIds: [...order].reverse(),
      },
    };
    expect(() => preserveTournamentHistory(wire, changed)).toThrow(
      /committed bracketPublication cannot be replaced/
    );
  });

  it("discloses the actual default Buchholz cut criterion and values rather than only the policy chain", () => {
    const state = largeEventSwissFixture();
    const preview = getQualificationPreview(state, 8);
    expect(preview.explanation).toContain("on Buchholz: 13.5 vs 12.5");
    const published = publishLargeEventBracket(state, preview).state;
    expect(published.bracketPublication!.qualificationExplanation).toBe(
      preview.explanation
    );
    const outside = getLargeEventPlayerStatus(
      published,
      player(published, preview.standings[8].player.id)
    );
    expect(outside.description).toContain(preview.explanation);
    const qualifier = getLargeEventPlayerStatus(
      published,
      player(published, preview.playerIds[7])
    );
    expect(qualifier.qualificationExplanation).toBe(preview.explanation);
    expect(qualifier.qualificationExplanation).not.toContain(
      "Director resolution"
    );
  });

  it("does not invent an outside resolved rank for old publications that saved only qualifier IDs", () => {
    const { published, reason } = reviewedTiedField();
    const legacy = JSON.parse(JSON.stringify(published)) as DirectorState;
    delete legacy.bracketPublication!.eligiblePlayerIds;
    delete legacy.bracketPublication!.qualificationExplanation;
    const before = JSON.stringify(legacy);
    const outside = getLargeEventPlayerStatus(legacy, player(legacy, "qa-p8"));
    expect(outside.kind).toBe("outside_cut");
    expect(outside.qualificationRank).toBeUndefined();
    expect(outside.description).toContain(
      "Outside the published qualifying field"
    );
    expect(outside.description).toContain("rank was not recorded");
    expect(outside.description).toContain(reason);
    expect(outside.description).not.toMatch(/Swiss finish #\d/);
    expect(
      getLargeEventPlayerStatus(legacy, player(legacy, "qa-p10"))
        .qualificationRank
    ).toBe(8);
    expect(JSON.stringify(legacy)).toBe(before);
  });

  it("can explain a legacy default Buchholz boundary without pretending its outside rank was published", () => {
    const state = largeEventSwissFixture();
    const preview = getQualificationPreview(state, 8);
    const legacy = publishLargeEventBracket(state, preview).state;
    delete legacy.bracketPublication!.eligiblePlayerIds;
    delete legacy.bracketPublication!.qualificationExplanation;
    const outside = getLargeEventPlayerStatus(
      legacy,
      player(legacy, preview.standings[8].player.id)
    );
    expect(outside.qualificationRank).toBeUndefined();
    expect(outside.qualificationExplanation).toBe(preview.explanation);
  });

  it("leaves resolved knockout placements and all game-based Swiss statistics untouched", () => {
    const { state, published } = reviewedTiedField();
    let finished = published;
    for (let round = 6; round <= 8; round++) {
      const games = finished.rounds
        .at(-1)!
        .games.map(game => ({ ...game, result: "0-1" as const }));
      finished = {
        ...finished,
        rounds: [
          ...finished.rounds.slice(0, -1),
          { ...finished.rounds.at(-1)!, games },
        ],
      };
      const nextGames = generateEliminationNextRound(
        games,
        finished.players,
        round + 1
      );
      if (nextGames.length)
        finished = {
          ...finished,
          rounds: [
            ...finished.rounds,
            { number: round + 1, status: "in_progress", games: nextGames },
          ],
          currentRound: round + 1,
        };
    }
    const officialBefore = getLargeEventOfficialResults(finished);
    const standingsBefore = getOfficialTournamentStandings(finished);
    const before = JSON.stringify(finished);
    for (const candidate of finished.players)
      getLargeEventPlayerStatus(finished, candidate);
    expect(JSON.stringify(finished)).toBe(before);
    expect(officialBefore.status).toBe("resolved");
    expect(getLargeEventOfficialResults(finished)).toEqual(officialBefore);
    expect(getOfficialTournamentStandings(finished)).toEqual(standingsBefore);
    expect(finished.rounds.slice(0, 5)).toEqual(state.rounds);
    expect(getSwissQualificationStandings(finished)).toEqual(
      getSwissQualificationStandings(state)
    );
  });
});
