import type { Player } from "./tournamentData";
import { resolveParticipant, type ParticipantIdentity } from "./participantIdentity";

/**
 * registrationStore — lightweight localStorage helper for tracking
 * tournament registrations on the player's device.
 *
 * Key: "otb_registrations"
 * Value: RegistrationEntry[]
 *
 * Used by the Join page to:
 *  1. Persist a registration on success.
 *  2. Detect a duplicate registration when the player revisits /join/:code.
 */

export interface RegistrationEntry {
  /** Normalised tournament ID (invite code or slug) */
  tournamentId: string;
  /** chess.com / Lichess username, lower-cased */
  username: string;
  /** Display name pulled from the API */
  name: string;
  /** ELO / rating at time of registration */
  rating: number;
  /** Tournament display name */
  tournamentName: string;
  /** ISO timestamp of registration */
  registeredAt: string;
  registrationKey?: string;
  playerId?: string;
  platform?: Player["platform"];
  registrationStatus?: "registered" | "checked_in";
  nextAction?: string;
}

const STORAGE_KEY = "otb_registrations";

function readAll(): RegistrationEntry[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeAll(entries: RegistrationEntry[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // Storage quota exceeded — silently ignore
  }
}

/**
 * Persist a new registration. If an entry for the same
 * canonical player (or provider-qualified legacy handle) exists, update it.
 */
export function saveRegistration(entry: RegistrationEntry): void {
  const entries = readAll();
  const idx = entries.findIndex(
    (e) =>
      e.tournamentId === entry.tournamentId &&
      (entry.playerId
        ? e.playerId === entry.playerId
        : !e.playerId && (entry.registrationKey
          ? e.registrationKey === entry.registrationKey
          : !e.registrationKey && e.username.toLowerCase() === entry.username.toLowerCase()
            && (e.platform ?? "chesscom") === (entry.platform ?? "chesscom")))
  );
  if (idx >= 0) {
    entries[idx] = entry;
  } else {
    entries.push(entry);
  }
  writeAll(entries);
}

/**
 * Return the stored registration for a given tournament + username,
 * or null if not found.
 */
export function getRegistration(
  tournamentId: string,
  username?: string,
  identity: Omit<ParticipantIdentity, "username"> = {},
): RegistrationEntry | null {
  const entries = readAll().filter(entry => entry.tournamentId === tournamentId);
  // A supplied identity must resolve uniquely; otherwise return the newest entry
  // so registering another person opens that participant's board on this device.
  const match = username || identity.playerId != null || identity.platform != null
    ? resolveParticipant(entries.map(entry => ({ ...entry, id: entry.playerId })), { username: username ?? "", ...identity })
    : entries[entries.length - 1];
  return match ?? null;
}

/**
 * Remove the registration for a given tournament + username.
 * Used by the "Register again" / "Not me" escape hatch.
 */
export function clearRegistration(
  tournamentId: string,
  username: string,
  identity: Omit<ParticipantIdentity, "username"> = {},
): void {
  const match = getRegistration(tournamentId, username, identity);
  if (!match) return;
  const entries = readAll().filter(
    (e) =>
      !(
        e.tournamentId === tournamentId &&
        (match.playerId ? e.playerId === match.playerId
          : match.registrationKey ? e.registrationKey === match.registrationKey
          : !e.playerId && !e.registrationKey && e.username.toLowerCase() === match.username.toLowerCase()
            && (e.platform ?? "chesscom") === (match.platform ?? "chesscom"))
      )
  );
  writeAll(entries);
}

/**
 * Return all stored registrations, sorted newest-first.
 */
export function getAllRegistrations(): RegistrationEntry[] {
  return readAll().sort(
    (a, b) => new Date(b.registeredAt).getTime() - new Date(a.registeredAt).getTime()
  );
}

/**
 * Remove all registrations older than `maxAgeDays` days.
 * Called on app startup to keep localStorage tidy.
 */
export function pruneOldRegistrations(maxAgeDays = 90): void {
  const cutoff = Date.now() - maxAgeDays * 24 * 60 * 60 * 1000;
  const entries = readAll().filter(
    (e) => new Date(e.registeredAt).getTime() > cutoff
  );
  writeAll(entries);
}

export interface RegistrationAcknowledgment {
  player: Player;
  registrationStatus: "registered" | "checked_in";
  alreadyRegistered: boolean;
  count?: number;
  nextAction?: string;
}

/** One active participant intent per event on this device, never keyed by name. */
export interface RegistrationAttempt {
  tournamentId: string;
  inviteCode: string;
  registrationKey: string;
  playerId: string;
  manualUsername: string;
  createdAt: string;
  /** Saved before POST; retries replay this exact payload, not the edited form. */
  player?: Player;
  acknowledgment?: RegistrationAcknowledgment;
}

const ATTEMPTS_KEY = "otb_registration_attempts_v1";

function readAttempts(): Record<string, RegistrationAttempt> {
  try {
    const raw = localStorage.getItem(ATTEMPTS_KEY);
    const data: unknown = raw ? JSON.parse(raw) : {};
    return data && typeof data === "object" && !Array.isArray(data)
      ? data as Record<string, RegistrationAttempt> : {};
  } catch { return {}; }
}

export function getRegistrationAttempt(tournamentId: string): RegistrationAttempt | null {
  const attempt = readAttempts()[tournamentId];
  return attempt?.tournamentId === tournamentId && attempt.registrationKey && attempt.playerId
    ? attempt : null;
}

/** Fail closed: a request must survive refresh before it may be sent. */
export function saveRegistrationAttempt(attempt: RegistrationAttempt): void {
  const attempts = readAttempts();
  attempts[attempt.tournamentId] = attempt;
  localStorage.setItem(ATTEMPTS_KEY, JSON.stringify(attempts));
  const saved = getRegistrationAttempt(attempt.tournamentId);
  if (JSON.stringify(saved) !== JSON.stringify(attempt)) {
    throw new Error("Registration could not be saved on this device. Enable browser storage and try again.");
  }
}

function newIdentity(): string {
  return globalThis.crypto?.randomUUID?.()
    ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

export function getOrCreateRegistrationAttempt(tournamentId: string, inviteCode: string): RegistrationAttempt {
  const existing = getRegistrationAttempt(tournamentId);
  if (existing) return existing;
  const registrationKey = `reg-${newIdentity()}`;
  const attempt: RegistrationAttempt = {
    tournamentId,
    inviteCode,
    registrationKey,
    playerId: `player-${newIdentity()}`,
    manualUsername: `manual-${registrationKey.slice(4)}`,
    createdAt: new Date().toISOString(),
  };
  saveRegistrationAttempt(attempt);
  return attempt;
}

/** Explicitly start another person; never silently rotate a pending request key. */
export function startAnotherRegistration(tournamentId: string, inviteCode: string): RegistrationAttempt {
  const attempts = readAttempts();
  const current = attempts[tournamentId];
  if (current?.player && !current.acknowledgment) {
    throw new Error("Confirm the pending registration before registering another person.");
  }
  delete attempts[tournamentId];
  localStorage.setItem(ATTEMPTS_KEY, JSON.stringify(attempts));
  return getOrCreateRegistrationAttempt(tournamentId, inviteCode);
}

/** Persist the canonical acknowledgment before any optional local roster update. */
export function acknowledgeRegistration(
  attempt: RegistrationAttempt,
  acknowledgment: RegistrationAcknowledgment,
  tournamentName: string,
): RegistrationAttempt {
  const saved = { ...attempt, acknowledgment };
  saveRegistrationAttempt(saved);
  saveRegistration({
    tournamentId: attempt.tournamentId,
    username: acknowledgment.player.username,
    name: acknowledgment.player.name,
    rating: acknowledgment.player.elo,
    tournamentName,
    registeredAt: new Date().toISOString(),
    registrationKey: attempt.registrationKey,
    playerId: acknowledgment.player.id,
    platform: acknowledgment.player.platform,
    registrationStatus: acknowledgment.registrationStatus,
    nextAction: acknowledgment.nextAction,
  });
  return saved;
}
