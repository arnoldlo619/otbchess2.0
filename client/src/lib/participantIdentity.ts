import type { Player } from "./tournamentData";

/** Event-scoped player IDs are authoritative; handles are legacy hints only. */
export interface ParticipantIdentity {
  username: string;
  playerId?: string | null;
  platform?: string | null;
}

export function participantIdentityFromParams(params: URLSearchParams): ParticipantIdentity {
  return {
    username: params.get("username") ?? "",
    playerId: params.get("playerId"),
    platform: params.get("platform"),
  };
}

/** Never select the first of several same-handle players or fall back from an explicit ID. */
export function resolveParticipant<T extends { id?: string; username: string; platform?: Player["platform"] }>(
  players: readonly T[],
  identity: ParticipantIdentity,
): T | undefined {
  if (identity.playerId != null) {
    return players.find(player => player.id === identity.playerId);
  }
  if (!identity.username) return undefined;
  const matches = players.filter(player =>
    player.username?.toLowerCase() === identity.username.toLowerCase()
    && (identity.platform == null || (player.platform ?? "chesscom") === identity.platform),
  );
  return matches.length === 1 ? matches[0] : undefined;
}

export function participantIdentityQuery(identity: ParticipantIdentity): string {
  const params = new URLSearchParams({ username: identity.username });
  if (identity.playerId != null) params.set("playerId", identity.playerId);
  if (identity.platform != null) params.set("platform", identity.platform);
  return params.toString();
}

export function participantPlayPath(tournamentId: string, identity: ParticipantIdentity): string {
  return `/tournament/${tournamentId}/play?${participantIdentityQuery(identity)}`;
}
