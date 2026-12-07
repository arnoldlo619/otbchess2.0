import type { DirectorState, ResultEntryActor } from "./directorState";
import type { Game, Player } from "./tournamentData";
import {
  computeStandings,
  elimRoundLabel,
  elimRoundsNeeded,
  generateEliminationFirstRound,
  getAdvancingPlayerId,
  getEliminationLoserId,
  isEliminationGameResolved,
  suggestElimCutoff,
  type StandingRow,
} from "./swiss";

export interface BracketPublication {
  id: string;
  cutoff: number;
  playerIds: string[];
  /** Complete reviewed eligible order, including players outside the cut. Absent on older publications. */
  eligiblePlayerIds?: string[];
  /** Frozen explanation of the actual comparison at the cut, not just the comparison policy. */
  qualificationExplanation?: string;
  swissRounds: number;
  fingerprint: string;
  publishedAt: string;
  resolutionReason?: string;
}

export interface QualificationResolution {
  playerIds: string[];
  reason: string;
}
export interface QualificationPreview {
  cutoff: number;
  eligibleCount: number;
  standings: StandingRow[];
  playerIds: string[];
  fingerprint: string;
  explanation: string;
  tiedPlayerIds: string[][];
  requiresResolution: boolean;
  resolution?: QualificationResolution;
  valid: boolean;
  reason?: string;
}

const comparisons = [
  { label: "points", value: (row: StandingRow) => row.points },
  { label: "Buchholz", value: (row: StandingRow) => row.buchholz },
  { label: "Buchholz Cut 1", value: (row: StandingRow) => row.buchholzCut1 },
  {
    label: "Sonneborn–Berger",
    value: (row: StandingRow) => row.sonnebornBerger,
  },
  {
    label: "effective rating",
    value: (row: StandingRow) =>
      row.player.pairingRating ?? row.player.elo ?? 1200,
  },
];

export const SWISS_QUALIFICATION_ORDER = comparisons
  .map(comparison => comparison.label)
  .join(" → ");
export function compareQualificationRows(
  a: StandingRow,
  b: StandingRow
): number {
  for (const comparison of comparisons) {
    const difference = comparison.value(b) - comparison.value(a);
    if (difference !== 0) return difference;
  }
  return 0;
}

export function getLargeEventReviewReason(
  state: DirectorState
): string | undefined {
  if (state.format !== "swiss_elim") return undefined;
  if (
    state.elimPhase !== "elimination" &&
    state.swissRounds !== undefined &&
    state.swissRounds !== state.totalRounds
  ) {
    return `Saved setup lists ${state.totalRounds} Swiss rounds, but qualification is set to ${state.swissRounds}. Confirm the Swiss round count in Settings before publishing a bracket. Recorded history has not been changed.`;
  }
  if (
    state.elimPhase === "elimination" &&
    state.rounds.some(
      round =>
        round.number > (state.swissRounds ?? 0) &&
        round.number < state.currentRound &&
        round.games.some(
          game => game.result === "½-½" && !getAdvancingPlayerId(game)
        )
    )
  ) {
    return "A historical knockout draw has no recorded advancing-player resolution, but a downstream round exists. Director review is required; no competitive history has been inferred or rewritten.";
  }
  return undefined;
}

export function getSwissQualificationStandings(
  state: DirectorState
): StandingRow[] {
  return computeStandings(
    state.players,
    state.rounds.filter(
      round => round.number <= (state.swissRounds ?? state.totalRounds)
    )
  );
}

/** A fingerprint covers competition inputs, not wall-clock timestamps or roster display fields. */
function qualificationFingerprint(
  state: DirectorState,
  cutoff: number,
  ids: string[],
  resolution?: QualificationResolution
): string {
  return JSON.stringify({
    swissRounds: state.swissRounds ?? state.totalRounds,
    cutoff,
    players: state.players.map(player => [
      player.id,
      player.withdrawn === true,
      player.pairingRating ?? player.elo ?? 1200,
    ]),
    games: state.rounds
      .filter(round => round.number <= (state.swissRounds ?? state.totalRounds))
      .flatMap(round =>
        round.games.map(game => [
          round.number,
          game.id,
          game.whiteId,
          game.blackId,
          game.result,
        ])
      ),
    ids,
    resolution: resolution?.reason.trim() ?? null,
  });
}

export function getQualificationPreview(
  state: DirectorState,
  requestedCutoff: number,
  resolution?: QualificationResolution
): QualificationPreview {
  const ranked = getSwissQualificationStandings(state).filter(
    standing => !standing.player.withdrawn
  );
  const maxCutoff = suggestElimCutoff(ranked.length);
  const cutoffValid =
    Number.isInteger(requestedCutoff) &&
    requestedCutoff >= 2 &&
    (requestedCutoff & (requestedCutoff - 1)) === 0 &&
    requestedCutoff <= maxCutoff &&
    requestedCutoff <= ranked.length;
  const cutoff = cutoffValid
    ? requestedCutoff
    : Math.min(maxCutoff, ranked.length);
  let standings = ranked;
  let resolutionValid = false;
  if (resolution) {
    const rows = new Map(ranked.map(row => [row.player.id, row]));
    const resolved = resolution.playerIds.map(id => rows.get(id));
    resolutionValid =
      resolution.reason.trim().length > 0 &&
      resolved.length === ranked.length &&
      new Set(resolution.playerIds).size === ranked.length &&
      resolved.every(Boolean) &&
      resolved.every(
        (row, index) =>
          index === 0 ||
          compareQualificationRows(resolved[index - 1]!, row!) <= 0
      );
    if (resolutionValid) standings = resolved as StandingRow[];
  }
  const tiedPlayerIds: string[][] = [];
  for (let index = 0; index < ranked.length; ) {
    let end = index + 1;
    while (
      end < ranked.length &&
      compareQualificationRows(ranked[index], ranked[end]) === 0
    )
      end++;
    if (end - index > 1 && index < cutoff)
      tiedPlayerIds.push(ranked.slice(index, end).map(row => row.player.id));
    index = end;
  }
  const requiresResolution = tiedPlayerIds.length > 0 && !resolutionValid;
  const last = standings[cutoff - 1];
  const below = standings[cutoff];
  let explanation =
    "All eligible players advance; there is no eligible player below the cut.";
  if (last && below) {
    const criterion = comparisons.find(
      comparison => comparison.value(last) !== comparison.value(below)
    );
    explanation = criterion
      ? `${last.player.name} qualifies ahead of ${below.player.name} on ${criterion.label}: ${criterion.value(last)} vs ${criterion.value(below)}. Earlier comparisons are equal.`
      : `All implemented comparisons tie for ${last.player.name} and ${below.player.name}. ${resolutionValid ? `Director resolution: ${resolution!.reason.trim()}` : "Director resolution is required; list order is not a competitive tiebreak."}`;
  }
  const swissCount = state.swissRounds ?? state.totalRounds;
  const swissRounds = state.rounds.filter(round => round.number <= swissCount);
  const completed =
    state.currentRound >= swissCount &&
    swissRounds.length === swissCount &&
    swissRounds.every(
      round =>
        round.games.length > 0 && round.games.every(game => game.result !== "*")
    );
  const reviewReason = getLargeEventReviewReason(state);
  const valid =
    !reviewReason &&
    cutoffValid &&
    completed &&
    !requiresResolution &&
    (!resolution || resolutionValid);
  const reason =
    reviewReason ??
    (!cutoffValid
      ? "Choose a power-of-two cut no larger than the eligible field."
      : !completed
        ? "Finish every Swiss qualification game before publishing the bracket."
        : requiresResolution
          ? "Resolve tied qualification or seed positions explicitly before publication."
          : resolution && !resolutionValid
            ? "Director resolution may reorder only players tied on every implemented comparison."
            : undefined);
  const playerIds = standings.slice(0, cutoff).map(row => row.player.id);
  return {
    cutoff,
    eligibleCount: ranked.length,
    standings,
    playerIds,
    fingerprint: qualificationFingerprint(
      state,
      cutoff,
      playerIds,
      resolutionValid ? resolution : undefined
    ),
    explanation,
    tiedPlayerIds,
    requiresResolution,
    valid,
    reason,
    ...(resolutionValid ? { resolution } : {}),
  };
}

export type LargeEventTransition =
  | { applied: true; state: DirectorState; alreadyCommitted?: boolean }
  | { applied: false; state: DirectorState; reason: string };

/** Preview and confirm carry identical IDs; changed eligibility/results force another review. */
export function publishLargeEventBracket(
  state: DirectorState,
  preview: QualificationPreview,
  now = new Date()
): LargeEventTransition {
  if (state.format !== "swiss_elim")
    return {
      applied: false,
      state,
      reason: "This event does not use Swiss qualification.",
    };
  if (state.elimPhase === "elimination") {
    if (state.bracketPublication?.fingerprint === preview.fingerprint)
      return { applied: true, state, alreadyCommitted: true };
    return {
      applied: false,
      state,
      reason:
        "A bracket is already published. Review existing competition history before changing it.",
    };
  }
  const current = getQualificationPreview(
    state,
    preview.cutoff,
    preview.resolution
  );
  if (
    current.fingerprint !== preview.fingerprint ||
    JSON.stringify(current.playerIds) !== JSON.stringify(preview.playerIds)
  ) {
    return {
      applied: false,
      state,
      reason:
        "The qualifying field changed. Review the revised list and confirm again.",
    };
  }
  if (!current.valid)
    return {
      applied: false,
      state,
      reason: current.reason ?? "The qualifying field needs review.",
    };
  const swissRounds = state.swissRounds ?? state.totalRounds;
  const roundNumber = swissRounds + 1;
  const seededPlayers = current.standings
    .slice(0, current.cutoff)
    .map(row => row.player);
  const games = generateEliminationFirstRound(seededPlayers, roundNumber);
  if (games.length === 0)
    return {
      applied: false,
      state,
      reason: "The bracket could not be generated.",
    };
  const publication: BracketPublication = {
    id: `${state.tournamentId}:bracket`,
    cutoff: current.cutoff,
    playerIds: current.playerIds,
    eligiblePlayerIds: current.standings.map(row => row.player.id),
    qualificationExplanation: current.explanation,
    swissRounds,
    fingerprint: current.fingerprint,
    publishedAt: now.toISOString(),
    ...(current.resolution
      ? { resolutionReason: current.resolution.reason.trim() }
      : {}),
  };
  return {
    applied: true,
    state: {
      ...state,
      swissRounds,
      elimPhase: "elimination",
      elimCutoff: current.cutoff,
      elimPlayers: seededPlayers,
      bracketPublication: publication,
      currentRound: roundNumber,
      totalRounds: swissRounds + elimRoundsNeeded(current.cutoff),
      elimRoundLabelText: elimRoundLabel(current.cutoff),
      rounds: [
        ...state.rounds.filter(round => round.number <= swissRounds),
        { number: roundNumber, status: "in_progress", games },
      ],
    },
  };
}

export interface OfficialPlacement {
  playerId: string;
  place: number;
}
export interface LargeEventOfficialResults {
  status: "resolved" | "pending" | "review_required";
  placements: OfficialPlacement[];
  reason?: string;
}

export function getLargeEventOfficialResults(
  state: DirectorState
): LargeEventOfficialResults {
  if (state.format !== "swiss_elim" || state.elimPhase !== "elimination")
    return { status: "pending", placements: [], reason: "Awaiting bracket." };
  const reviewReason = getLargeEventReviewReason(state);
  if (reviewReason)
    return { status: "review_required", placements: [], reason: reviewReason };
  const rounds = state.rounds
    .filter(round => round.number > (state.swissRounds ?? 0))
    .sort((a, b) => a.number - b.number);
  if (!rounds.length)
    return {
      status: "review_required",
      placements: [],
      reason:
        "Published bracket history is missing; director review is required.",
    };
  const last = rounds[rounds.length - 1];
  const championship = last.games.filter(game => !game.isThirdPlace);
  if (championship.length !== 1 || last.number < state.totalRounds)
    return {
      status: "pending",
      placements: [],
      reason: "Bracket play is still in progress.",
    };
  const final = championship[0];
  if (final.whiteId === "BYE" || final.blackId === "BYE")
    return {
      status: "review_required",
      placements: [],
      reason:
        "A legacy final contains a bye. Review competition history before publishing results.",
    };
  if (
    rounds.some(round =>
      round.games.some(game => !isEliminationGameResolved(game))
    )
  )
    return {
      status: "pending",
      placements: [],
      reason:
        "Tiebreak required or game result pending. Resolve every knockout game before publishing results.",
    };
  const champion = getAdvancingPlayerId(final);
  const runnerUp = getEliminationLoserId(final);
  if (!champion || !runnerUp)
    return {
      status: "pending",
      placements: [],
      reason: "The final needs an advancing-player resolution.",
    };
  const placements: OfficialPlacement[] = [
    { playerId: champion, place: 1 },
    { playerId: runnerUp, place: 2 },
  ];
  const consolation = last.games.find(game => game.isThirdPlace);
  if (consolation) {
    const third = getAdvancingPlayerId(consolation);
    const fourth = getEliminationLoserId(consolation);
    if (!third || !fourth)
      return {
        status: "pending",
        placements: [],
        reason: "The third-place game needs resolution.",
      };
    placements.push(
      { playerId: third, place: 3 },
      { playerId: fourth, place: 4 }
    );
  }
  if (
    placements.some(
      placement =>
        !state.players.some(player => player.id === placement.playerId)
    ) ||
    new Set(placements.map(placement => placement.playerId)).size !==
      placements.length
  )
    return {
      status: "review_required",
      placements: [],
      reason:
        "Legacy podium identities are ambiguous; director review is required.",
    };
  return { status: "resolved", placements };
}

/** Official placements reorder the existing game-based statistics, not the recorded scores. */
export function getOfficialTournamentStandings(
  state: DirectorState
): StandingRow[] {
  const rows = computeStandings(state.players, state.rounds);
  if (state.format !== "swiss_elim") return rows;
  const official = state.officialResults ?? getLargeEventOfficialResults(state);
  if (official.status !== "resolved") return rows;
  const byId = new Map(rows.map(row => [row.player.id, row]));
  const placed = official.placements.flatMap(placement => {
    const row = byId.get(placement.playerId);
    return row ? [{ ...row, rank: placement.place }] : [];
  });
  const ids = new Set(placed.map(row => row.player.id));
  return [
    ...placed,
    ...getSwissQualificationStandings(state)
      .filter(row => !ids.has(row.player.id))
      .map((row, index) => ({
        ...(byId.get(row.player.id) ?? row),
        rank: placed.length + index + 1,
      })),
  ];
}

export function resolveLargeEventTiebreak(
  state: DirectorState,
  gameId: string,
  playerId: string,
  reason: string,
  actor: ResultEntryActor,
  now = new Date()
): LargeEventTransition {
  const round = state.rounds.find(candidate =>
    candidate.games.some(game => game.id === gameId)
  );
  const game = round?.games.find(candidate => candidate.id === gameId);
  if (
    state.format !== "swiss_elim" ||
    state.elimPhase !== "elimination" ||
    state.status === "completed" ||
    !game ||
    game.result !== "½-½" ||
    (playerId !== game.whiteId && playerId !== game.blackId) ||
    playerId === "BYE" ||
    !reason.trim()
  )
    return {
      applied: false,
      state,
      reason:
        "Choose one of the drawn game's players and record the playoff or ruling.",
    };
  if (
    game.advancingPlayerId === playerId &&
    game.advancementReason === reason.trim()
  )
    return { applied: true, state, alreadyCommitted: true };
  if (state.rounds.some(candidate => candidate.number > round!.number))
    return {
      applied: false,
      state,
      reason:
        "A downstream round exists. Use the previous-round correction safeguards before changing advancement.",
    };
  return {
    applied: true,
    state: {
      ...state,
      rounds: state.rounds.map(candidate => ({
        ...candidate,
        games: candidate.games.map(match =>
          match.id === gameId
            ? {
                ...match,
                advancingPlayerId: playerId,
                advancementReason: reason.trim(),
                advancementResolvedAt: now.toISOString(),
              }
            : match
        ),
      })),
      resultHistory: [
        ...(state.resultHistory ?? []),
        {
          id: `${now.getTime()}-${gameId}-advance`,
          timestamp: now.toISOString(),
          gameId,
          round: game.round,
          board: game.board,
          whiteId: game.whiteId,
          blackId: game.blackId,
          previousResult: game.result,
          newResult: game.result,
          action: "corrected",
          actorId: actor.id,
          actorName: actor.displayName,
          advancingPlayerId: playerId,
          advancementReason: reason.trim(),
        },
      ],
    },
  };
}

/** Publication ranks are eligibility/ruling ranks, never replacements for game-based Swiss ranks. */
export function getLargeEventQualificationStatus(
  state: DirectorState,
  player: Player
): {
  swissRank: number;
  qualificationRank?: number;
  cutoff?: number;
  qualificationSummary: string;
  qualificationExplanation?: string;
} {
  const standings = getSwissQualificationStandings(state);
  const swissRank =
    standings.find(row => row.player.id === player.id)?.rank ?? 0;
  const publication = state.bracketPublication;
  const qualifyingIds =
    publication?.playerIds ??
    state.elimPlayers?.map(candidate => candidate.id) ??
    [];
  const cutoff = publication?.cutoff ?? state.elimCutoff;
  // Legacy publications record seeds, but cannot establish an outside player's resolved rank.
  const order = publication?.eligiblePlayerIds ?? qualifyingIds;
  const index = order.indexOf(player.id);
  const qualificationRank = index >= 0 ? index + 1 : undefined;
  const qualificationSummary = player.withdrawn
    ? "Withdrawn · Your Swiss games remain recorded."
    : state.elimPhase !== "elimination"
      ? `Swiss standings #${swissRank} · Awaiting published qualification.`
      : qualificationRank !== undefined
        ? `Swiss finish #${qualificationRank} · Top ${cutoff ?? qualifyingIds.length} advance (published qualification order).`
        : "Outside the published qualifying field · Resolved qualification rank was not recorded in this older publication.";
  let qualificationExplanation = publication?.qualificationExplanation;
  const resolutionReason = publication?.resolutionReason?.trim();
  if (
    !qualificationExplanation &&
    state.elimPhase === "elimination" &&
    !resolutionReason
  ) {
    const last = standings.find(row => row.player.id === qualifyingIds.at(-1));
    const below = standings.find(
      row => !row.player.withdrawn && !qualifyingIds.includes(row.player.id)
    );
    const criterion =
      last &&
      below &&
      comparisons.find(
        comparison => comparison.value(last) !== comparison.value(below)
      );
    if (last && below && criterion) {
      qualificationExplanation = `${last.player.name} qualifies ahead of ${below.player.name} on ${criterion.label}: ${criterion.value(last)} vs ${criterion.value(below)}. Earlier comparisons are equal.`;
    }
  }
  if (
    resolutionReason &&
    !qualificationExplanation?.includes(
      `Director resolution: ${resolutionReason}`
    )
  ) {
    qualificationExplanation = [
      qualificationExplanation,
      `Director resolution: ${resolutionReason}`,
    ]
      .filter(Boolean)
      .join(" ");
  }
  return {
    swissRank,
    qualificationRank,
    cutoff,
    qualificationSummary,
    qualificationExplanation,
  };
}

export function getLargeEventPlayerStatus(
  state: DirectorState,
  player: Player
): {
  kind: string;
  title: string;
  description: string;
  game?: Game;
  swissRank: number;
  qualificationRank?: number;
  cutoff?: number;
  qualificationSummary: string;
  qualificationExplanation?: string;
} {
  const base = getLargeEventQualificationStatus(state, player);
  if (player.withdrawn)
    return {
      ...base,
      kind: "withdrawn",
      title: "Withdrawn",
      description: "Your Swiss games remain in qualification history.",
    };
  if (state.elimPhase !== "elimination")
    return {
      ...base,
      kind: "awaiting_bracket",
      title: "Awaiting bracket",
      description:
        "The director will review qualification and explicitly publish the seeded bracket.",
    };
  const qualifyingIds =
    state.bracketPublication?.playerIds ??
    state.elimPlayers?.map(candidate => candidate.id) ??
    [];
  if (!qualifyingIds.includes(player.id))
    return {
      ...base,
      kind: "outside_cut",
      title: "Swiss qualification complete",
      description: `${base.qualificationSummary} ${base.qualificationExplanation ?? ""} View bracket to follow the knockout stage.`,
    };
  const current = state.rounds
    .find(round => round.number === state.currentRound)
    ?.games.find(
      game => game.whiteId === player.id || game.blackId === player.id
    );
  if (current && current.result === "½-½" && !getAdvancingPlayerId(current))
    return {
      ...base,
      kind: "tiebreak",
      title: "Tiebreak required",
      description:
        "Your drawn game is recorded. Awaiting the director's playoff or ruling to decide who advances.",
      game: current,
    };
  if (current?.isThirdPlace && !isEliminationGameResolved(current))
    return {
      ...base,
      kind: "third_place",
      title: "Third-place game",
      description: "Your consolation assignment is ready.",
      game: current,
    };
  if (current && (current.whiteId === "BYE" || current.blackId === "BYE"))
    return {
      ...base,
      kind: "bye",
      title: "Bracket bye",
      description:
        "You advance automatically. Awaiting the next assigned opponent.",
      game: current,
    };
  if (current && current.result === "*")
    return {
      ...base,
      kind: "assigned",
      title: state.elimRoundLabelText ?? "Knockout assignment",
      description: `Board ${current.board} · Playing as ${current.whiteId === player.id ? "White" : "Black"}`,
      game: current,
    };
  const last = state.rounds
    .filter(round => round.number > (state.swissRounds ?? 0))
    .flatMap(round => round.games)
    .filter(game => game.whiteId === player.id || game.blackId === player.id)
    .at(-1);
  if (last && getEliminationLoserId(last) === player.id)
    return {
      ...base,
      kind: "eliminated",
      title: "Knockout complete",
      description:
        "You were eliminated from championship play. Your recorded games and Swiss finish remain available.",
      game: last,
    };
  return {
    ...base,
    kind: "pending_assignment",
    title: "Awaiting next assignment",
    description:
      "You have advanced. A dependent game or tiebreak must be resolved before the next round is published.",
  };
}
