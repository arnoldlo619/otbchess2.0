import { generateEliminationFirstRound, getAdvancingPlayerId, getEliminationLoserId } from "../client/src/lib/swiss.js";
import type { DirectorState } from "../client/src/lib/directorState.js";
import { getLargeEventOfficialResults, getOfficialTournamentStandings, getQualificationPreview, getSwissQualificationStandings } from "../client/src/lib/largeEvent.js";

export type PersistedTournament = Record<string, unknown>;
export class TournamentCommitError extends Error {
  constructor(public code: string, message: string) { super(message); }
}

export function asDirectorState(state: PersistedTournament): DirectorState {
  return state as unknown as DirectorState;
}
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, canonical(item)]));
  return value;
}
const same = (left: unknown, right: unknown) => JSON.stringify(canonical(left)) === JSON.stringify(canonical(right));

export function isPublicationRetry(current: PersistedTournament, incoming: PersistedTournament): boolean {
  if (!current.bracketPublication || !incoming.bracketPublication) return false;
  const competition = (state: PersistedTournament) => {
    const publication = { ...(state.bracketPublication as PersistedTournament) };
    delete publication.publishedAt;
    return { publication, status: state.status, format: state.format, currentRound: state.currentRound, totalRounds: state.totalRounds, swissRounds: state.swissRounds, elimPhase: state.elimPhase, elimCutoff: state.elimCutoff, rounds: state.rounds, officialResults: state.officialResults, playerIds: (state.players as Array<{ id: string; withdrawn?: boolean; elo: number; pairingRating?: number }> | undefined)?.map((player) => [player.id, player.withdrawn === true, player.pairingRating ?? player.elo]), seeds: (state.elimPlayers as Array<{ id: string }> | undefined)?.map((player) => player.id) };
  };
  return same(competition(current), competition(incoming));
}

/** Merge fields older clients cannot know. Never regenerate historic bracket paths. */
export function preserveTournamentHistory(current: PersistedTournament | null, incoming: PersistedTournament): PersistedTournament {
  if (!current) return incoming;
  // Other formats retain their existing correction/reset contracts.
  if (current.format !== "swiss_elim" && incoming.format !== "swiss_elim") return { ...current, ...incoming };
  const merged = { ...current, ...incoming };
  for (const field of ["tournamentId", "format"] as const) {
    if (current[field] !== undefined && incoming[field] !== undefined && current[field] !== incoming[field]) throw new TournamentCommitError("published_history_conflict", "The saved event identity and competition format cannot change.");
  }
  if (current.elimPhase === "elimination" && incoming.elimPhase !== undefined && incoming.elimPhase !== "elimination") throw new TournamentCommitError("published_history_conflict", "A published bracket cannot return to qualification.");
  if (current.bracketPublication && incoming.totalRounds !== undefined && current.totalRounds !== incoming.totalRounds) throw new TournamentCommitError("published_history_conflict", "Published bracket round count cannot change.");
  for (const field of ["bracketPublication", "officialResults", "completionAnnouncement"] as const) {
    if (current[field] !== undefined) {
      if (incoming[field] !== undefined && !same(current[field], incoming[field])) {
        throw new TournamentCommitError("published_history_conflict", `The committed ${field} cannot be replaced. Reload the published event.`);
      }
      merged[field] = current[field];
    }
  }
  if (Array.isArray(current.players) && Array.isArray(incoming.players)) {
    const incomingIds = new Set(incoming.players.map((player) => (player as { id?: string }).id));
    const historicIds = new Set((Array.isArray(current.rounds) ? current.rounds : []).flatMap((round) => {
      const games = (round as { games?: Array<{ whiteId: string; blackId: string }> }).games ?? [];
      return games.flatMap((game) => [game.whiteId, game.blackId]);
    }));
    if (current.players.some((player) => historicIds.has((player as { id: string }).id) && !incomingIds.has((player as { id: string }).id))) {
      throw new TournamentCommitError("recorded_history_conflict", "Recorded players must remain in tournament history; withdraw them instead of deleting them.");
    }
  }
  if (Array.isArray(current.rounds) && Array.isArray(incoming.rounds)) {
    const oldGames = new Map(current.rounds.flatMap((round) => ((round as { games?: PersistedTournament[] }).games ?? []).map((game) => [game.id, game] as const)));
    const nextGames = incoming.rounds.flatMap((round) => ((round as { games?: PersistedTournament[] }).games ?? []));
    const nextIds = new Set(nextGames.map((game) => game.id));
    // Existing correction safeguards may discard an unplayed downstream round.
    const correctionRecorded = Array.isArray(incoming.resultHistory) && incoming.resultHistory.length > ((current.resultHistory as unknown[] | undefined)?.length ?? 0);
    if (current.bracketPublication && !correctionRecorded && Array.from(oldGames.values()).some((game) => !nextIds.has(game.id))) throw new TournamentCommitError("published_history_conflict", "Published bracket paths cannot disappear without a recorded correction.");
    if (Array.from(oldGames.values()).some((game) => game.result !== "*" && !nextIds.has(game.id))) {
      throw new TournamentCommitError("recorded_history_conflict", "A recorded game cannot disappear from tournament history.");
    }
    merged.rounds = incoming.rounds.map((round) => {
      const data = round as PersistedTournament & { games?: PersistedTournament[] };
      return { ...data, games: (data.games ?? []).map((game) => {
        const old = oldGames.get(game.id);
        if (!old) return game;
        const result = { ...old, ...game };
        if (current.bracketPublication && (old.whiteId !== result.whiteId || old.blackId !== result.blackId) && !(Array.isArray(incoming.resultHistory) && incoming.resultHistory.length > ((current.resultHistory as unknown[] | undefined)?.length ?? 0))) {
          throw new TournamentCommitError("published_history_conflict", "Board renumbering cannot change published opponents; use recorded correction safeguards.");
        }
        for (const key of ["bracketSlot", "sourceGameIds", "isThirdPlace"] as const) {
          if (old[key] !== undefined) {
            if (game[key] !== undefined && !same(old[key], game[key])) throw new TournamentCommitError("published_history_conflict", "Published match relationships cannot be changed by renumbering boards.");
            result[key] = old[key];
          }
        }
        return result;
      }) };
    });
  }
  if (current.bracketPublication) {
    const rounds = asDirectorState(merged).rounds;
    const gamesById = new Map(rounds.flatMap((round) => round.games.map((game) => [game.id, game] as const)));
    for (const game of Array.from(gamesById.values())) {
      if (!game.sourceGameIds?.length) continue;
      const parents = game.sourceGameIds.map((id) => gamesById.get(id));
      const expectedIds = parents.map((parent) => parent ? (game.isThirdPlace ? getEliminationLoserId(parent) : getAdvancingPlayerId(parent)) : undefined);
      if (expectedIds.some((id) => !id) || !same(expectedIds, [game.whiteId, game.blackId])) {
        throw new TournamentCommitError("published_history_conflict", "Dependent opponents must match the resolved source matches.");
      }
    }
  }
  if (current.format === "swiss_elim" && current.elimPhase === "elimination") {
    for (const key of ["swissRounds", "elimCutoff", "elimPlayers"] as const) {
      if (incoming[key] !== undefined && !same(current[key], incoming[key])) {
        // elimPlayers display fields can legitimately change; seed IDs cannot.
        if (key === "elimPlayers" && Array.isArray(current[key]) && Array.isArray(incoming[key]) && same(current[key].map((p) => (p as { id: string }).id), incoming[key].map((p) => (p as { id: string }).id))) continue;
        throw new TournamentCommitError("published_history_conflict", "Published qualification count and seed identities cannot be replaced.");
      }
      merged[key] = current[key];
    }
    if (!current.bracketPublication && incoming.bracketPublication) throw new TournamentCommitError("legacy_review_required", "Legacy bracket paths already exist. Review them instead of publishing a replacement bracket.");
  }
  if (current.status === "completed") {
    const competition = (state: PersistedTournament) => ({ rounds: state.rounds, playerIds: (state.players as Array<{ id: string }> | undefined)?.map((p) => p.id), format: state.format, swissRounds: state.swissRounds, totalRounds: state.totalRounds });
    if (!same(competition(current), competition(merged))) throw new TournamentCommitError("published_results_locked", "Published results are preserved. Director review is required before changing competition history.");
    merged.status = "completed";
  }
  return merged;
}

export function validateBracketPublication(current: PersistedTournament | null, next: PersistedTournament): void {
  if (next.format !== "swiss_elim" || !next.bracketPublication || current?.bracketPublication) return;
  const state = asDirectorState(next);
  const publication = state.bracketPublication!;
  if (publication.id !== `${state.tournamentId}:bracket` || publication.swissRounds !== state.swissRounds || state.elimPhase !== "elimination" || publication.cutoff !== state.elimCutoff || !Array.isArray(publication.playerIds) || new Set(publication.playerIds).size !== publication.cutoff || !same(publication.playerIds, state.elimPlayers?.map((player) => player.id))) {
    throw new TournamentCommitError("invalid_bracket_publication", "Committed cut and seed IDs must match the reviewed field.");
  }
  const eligibleIds = getSwissQualificationStandings(state).filter((row) => !row.player.withdrawn).map((row) => row.player.id);
  const resolution = publication.resolutionReason ? { playerIds: [...publication.playerIds, ...eligibleIds.filter((id) => !publication.playerIds.includes(id))], reason: publication.resolutionReason } : undefined;
  const preview = getQualificationPreview(state, publication.cutoff, resolution);
  if (!preview.valid || !same(preview.playerIds, publication.playerIds) || preview.fingerprint !== publication.fingerprint) {
    throw new TournamentCommitError("qualification_changed", preview.reason ?? "Qualification changed. Review the current seed list before publication.");
  }
  const first = state.rounds.find((round) => round.number === publication.swissRounds + 1);
  const seeded = publication.playerIds.map((id) => state.players.find((player) => player.id === id)!);
  const expected = generateEliminationFirstRound(seeded, publication.swissRounds + 1);
  if (!first || first.games.some((game) => {
    const slot = expected.find((candidate) => candidate.bracketSlot === game.bracketSlot);
    return !slot || slot.whiteId !== game.whiteId || slot.blackId !== game.blackId;
  })) throw new TournamentCommitError("invalid_bracket_publication", "Published opponents must match the reviewed seed layout.");
  const participants = first?.games.flatMap((game) => [game.whiteId, game.blackId]).filter((id) => id !== "BYE") ?? [];
  if (first?.games.length !== publication.cutoff / 2 || new Set(first.games.map((game) => game.bracketSlot)).size !== first.games.length || first.games.some((game) => !Number.isInteger(game.bracketSlot) || game.bracketSlot! < 0 || game.bracketSlot! >= first.games.length)) {
    throw new TournamentCommitError("invalid_bracket_publication", "Each first-round match needs a unique stable bracket slot.");
  }
  if (participants.length !== publication.cutoff || new Set(participants).size !== publication.cutoff || participants.some((id) => !publication.playerIds.includes(id))) {
    throw new TournamentCommitError("invalid_bracket_publication", "First-round assignments must contain each committed qualifier exactly once.");
  }
}

export function prepareCompletedTournament(current: PersistedTournament | null, incoming: PersistedTournament): PersistedTournament {
  const state = preserveTournamentHistory(current, incoming);
  if (!Array.isArray(state.players) || !Array.isArray(state.rounds) || (state.format === "swiss_elim" && (state.rounds.length === 0 || state.rounds.some((round) => !(round as { games?: unknown[] }).games?.length || (round as { games: Array<{ result?: string }> }).games.some((game) => !game.result || game.result === "*"))))) {
    throw new TournamentCommitError("results_pending", "Record every game result before completing the tournament.");
  }
  if (state.format === "swiss_elim") {
    const directorState = asDirectorState(state);
    const knockout = directorState.rounds.filter((round) => round.number > (directorState.swissRounds ?? 0));
    if (!directorState.bracketPublication && knockout.some((round) => round.games.some((game) => game.result === "½-½" && !getAdvancingPlayerId(game)) && knockout.some((next) => next.number > round.number))) {
      throw new TournamentCommitError("legacy_review_required", "Legacy downstream pairings follow an unresolved draw. Review competition history before publishing results.");
    }
    const official = getLargeEventOfficialResults(directorState);
    if (official.status !== "resolved") throw new TournamentCommitError(official.status === "review_required" ? "legacy_review_required" : "results_pending", official.reason ?? "Resolve the knockout final before completion.");
    state.officialResults = current?.officialResults ?? official;
  }
  return { ...state, status: "completed", rounds: state.rounds.map((round) => ({ ...(round as PersistedTournament), status: "completed" })), ...(Array.isArray(state.quadSections) ? { quadSections: state.quadSections.map((section) => ({ ...(section as PersistedTournament), status: "completed" })) } : {}) };
}

export function publicationResponse(state: PersistedTournament) {
  const publication = asDirectorState(state).bracketPublication;
  return publication ? { publication, committedCount: publication.cutoff, playerIds: publication.playerIds } : {};
}

export function officialCompletionPayload(state: PersistedTournament) {
  const rows = getOfficialTournamentStandings(asDirectorState(state));
  const official = asDirectorState(state).officialResults ?? (state.format === "swiss_elim" ? getLargeEventOfficialResults(asDirectorState(state)) : undefined);
  const podiumRows = state.format === "swiss_elim"
    ? (official?.status === "resolved" ? official.placements.filter((placement) => placement.place <= 3).flatMap((placement) => {
      const row = rows.find((candidate) => candidate.player.id === placement.playerId);
      return row ? [{ ...row, rank: placement.place }] : [];
    }) : [])
    : rows.filter((row) => row.rank <= 3);
  return { tournamentName: String(state.tournamentName ?? "Tournament"), championName: rows[0]?.player.name ?? "Unknown", standings: rows.map((row) => ({ username: row.player.username, rank: row.rank, points: row.points })), podium: podiumRows.map((row) => ({ rank: row.rank, playerId: row.player.id, playerName: row.player.name, score: row.points, totalRounds: Number(state.totalRounds ?? 0) })) };
}
