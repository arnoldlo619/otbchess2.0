// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { addPlayerToTournament, applyLatePlayerRegistration, loadTournamentState, type DirectorState } from "../client/src/lib/directorState";
import { largeEventPlayers } from "./fixtures/large-event-audit";
import { generateSwissPairings } from "../client/src/lib/swiss";
import { registerTournament } from "../client/src/lib/tournamentRegistry";

const base = (): DirectorState => ({ tournamentId: "qa-private-identity", tournamentName: "Private identity fixture", format: "swiss", totalRounds: 5, currentRound: 0, status: "registration", roundMinutes: 25, rounds: [], players: [{ ...largeEventPlayers(1)[0], username: "Shared_Handle", platform: "chesscom" }] });
function save(state: DirectorState) { localStorage.setItem(`otb-director-state-v3-${state.tournamentId}`, JSON.stringify({ schemaVersion: 3, savedAt: new Date().toISOString(), state })); }
afterEach(() => localStorage.clear());

describe("director participant identity", () => {
  it("retains reviewed event settings during bootstrap without publishing the local director code", () => {
    registerTournament({ id: "qa-private-settings", name: "Reviewed settings", inviteCode: "AB-CD_E7", directorCode: "PRIVATE-LOCAL-CODE", venue: "Private hall", date: "2026-12-06", description: "", format: "swiss", rounds: 7, maxPlayers: 24, timeBase: 3, timeIncrement: 2, timePreset: "3+2", ratingSystem: "lichess", ratingType: "blitz", createdAt: "2026-12-06T00:00:00.000Z" });
    expect(addPlayerToTournament("qa-private-settings", largeEventPlayers(1)[0]).success).toBe(true);
    const state = loadTournamentState("qa-private-settings")!;
    expect(state).toMatchObject({ format: "swiss", totalRounds: 7, maxPlayers: 24, timeBase: 3, timeIncrement: 2, timePreset: "3+2", ratingSystem: "lichess", ratingType: "blitz" });
    expect(state.config?.directorCode).toBe("");
  });
  it("rejects the same online identity with different casing without overwriting its history", () => {
    const state = base();
    state.players[0].points = 2;
    save(state);
    expect(addPlayerToTournament(state.tournamentId, { ...state.players[0], id: "retry", username: "shared_handle", points: 0 })).toEqual({ success: false, reason: "duplicate" });
    expect(loadTournamentState(state.tournamentId)?.players[0].points).toBe(2);
  });
  it("does not confuse the same handle on distinct providers", () => {
    const state = base(); save(state);
    expect(addPlayerToTournament(state.tournamentId, { ...state.players[0], id: "lichess-person", platform: "lichess" })).toEqual({ success: true, reason: "ok" });
    expect(loadTournamentState(state.tournamentId)?.players).toHaveLength(2);
  });
  it("permits separate manual participants with the same display name and stable distinct handles", () => {
    const state = { ...base(), players: [] }; save(state);
    const player = { ...largeEventPlayers(1)[0], name: "Alex Smith", ratingSource: "manual" as const };
    expect(addPlayerToTournament(state.tournamentId, { ...player, id: "manual-person-a", username: "manual_key_a" }).success).toBe(true);
    expect(addPlayerToTournament(state.tournamentId, { ...player, id: "manual-person-b", username: "manual_key_b" }).success).toBe(true);
    expect(loadTournamentState(state.tournamentId)?.players).toHaveLength(2);
  });
  it("uses the same provider-aware rule for a Round 1 walk-in without losing existing games", () => {
    const state = base(); state.players.push(largeEventPlayers(2)[1]);
    state.status = "in_progress"; state.currentRound = 1;
    state.rounds = [{ number: 1, status: "in_progress", games: generateSwissPairings(state.players, [], 1) }];
    const duplicate = applyLatePlayerRegistration(state, { ...state.players[0], id: "retry", username: "SHARED_HANDLE" });
    expect(duplicate.outcome.duplicate).toBe(true);
    expect(duplicate.state).toBe(state);
    const other = applyLatePlayerRegistration(state, { ...state.players[0], id: "lichess-walkin", platform: "lichess" });
    expect(other.state.players).toHaveLength(3);
    expect(other.state.rounds[0].games.length).toBeGreaterThan(0);
  });
});
