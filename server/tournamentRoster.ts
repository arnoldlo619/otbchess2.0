import { createHash } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import type { getDb } from "./db.js";
import { tournamentState } from "../shared/schema.js";
import type { TournamentDocument } from "./tournamentConfig.js";

export type TournamentTransaction = Parameters<Parameters<Awaited<ReturnType<typeof getDb>>["transaction"]>[0]>[0];
export type RosterPlayer = Record<string, unknown>;

/** Stable PK is the lock anchor: user_tournaments.tournamentId is not UNIQUE. */
export async function lockTournament(tx: TournamentTransaction, id: string, initialState?: TournamentDocument) {
  if (initialState) {
    await tx.insert(tournamentState).values({ tournamentId: id, stateJson: JSON.stringify(initialState), revision: 0 })
      .onDuplicateKeyUpdate({ set: { tournamentId: sql`${tournamentState.tournamentId}` } });
  }
  // All new tournament transactions lock state first, then registry, then roster.
  await tx.execute(sql`SELECT tournament_id FROM tournament_state WHERE tournament_id = ${id} FOR UPDATE`);
  const [state] = await tx.select().from(tournamentState).where(eq(tournamentState.tournamentId, id)).limit(1).for("update");
  await tx.execute(sql`SELECT tournament_id FROM user_tournaments WHERE tournament_id = ${id} FOR UPDATE`);
  return state;
}

export function isManualPlayer(player: RosterPlayer): boolean {
  return player.ratingSource === "manual" || player.ratingSource === "default" || player.platform === "manual"
    || (typeof player.username === "string" && player.username.startsWith("manual-"));
}
export function playerIdentity(player: RosterPlayer): string | null {
  const username = typeof player.username === "string" ? player.username.trim().toLowerCase() : "";
  if (isManualPlayer(player)) {
    if (typeof player.registrationKey === "string" && player.registrationKey) return `manual:${player.registrationKey}`;
    return username ? `manual:${username}` : null;
  }
  return username ? `${player.platform === "lichess" ? "lichess" : "chesscom"}:${username}` : null;
}
export function databasePlayerIdentity(player: RosterPlayer): string {
  const identity = playerIdentity(player) ?? `id:${String(player.id)}`;
  return `identity:${createHash("sha256").update(identity).digest("hex")}`;
}
export function sameRosterPlayer(left: RosterPlayer, right: RosterPlayer): boolean {
  if (left.id && right.id && left.id === right.id) return true;
  if (left.registrationKey && right.registrationKey && left.registrationKey === right.registrationKey) return true;
  const identity = playerIdentity(left);
  return !!identity && identity === playerIdentity(right);
}
/** State wins for history, points, withdrawals and check-in; registrations only add missing people. */
export function mergeTournamentRoster(statePlayers: unknown, registrations: RosterPlayer[]): RosterPlayer[] {
  const result = Array.isArray(statePlayers) ? statePlayers.filter((player): player is RosterPlayer => !!player && typeof player === "object") : [];
  const merged = [...result];
  for (const player of registrations) if (!merged.some((existing) => sameRosterPlayer(existing, player))) merged.push(player);
  return merged;
}
export function parseRegisteredPlayers(rows: Array<{ playerJson: string }>): RosterPlayer[] {
  return rows.map((row) => JSON.parse(row.playerJson) as RosterPlayer);
}
