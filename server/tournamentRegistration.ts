import { createHash } from "node:crypto";
import type { RequestHandler } from "express";
import { eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import { getDb } from "./db.js";
import { tournamentPlayers, tournamentState, userTournaments } from "../shared/schema.js";
import { getTournamentRegistrationPolicy } from "../shared/tournamentRegistration.js";
import { canonicalTournamentConfig, initialTournamentDocument, parseTournamentDocument, tournamentLifecycle, type TournamentDocument, type TournamentMetadata } from "./tournamentConfig.js";
import { databasePlayerIdentity, isManualPlayer, lockTournament, mergeTournamentRoster, parseRegisteredPlayers, sameRosterPlayer, type RosterPlayer } from "./tournamentRoster.js";
import { logger } from "./logger.js";

export class RegistrationError extends Error {
  constructor(public code: string, message: string, public status = 409) { super(message); }
}

function preparePlayer(input: RosterPlayer, registrationKey: string | undefined, policy: ReturnType<typeof getTournamentRegistrationPolicy>): RosterPlayer {
  const manual = isManualPlayer(input);
  const name = typeof input.name === "string" ? input.name.trim() : "";
  let player: RosterPlayer = { ...input, username: String(input.username).trim().toLowerCase() };
  if (manual || policy.allowUnrated) {
    if (!name) throw new RegistrationError("name_required", "Enter the participant's name", 400);
    if (!policy.allowManualRating && !policy.allowUnrated) throw new RegistrationError("rating_policy_mismatch", "This event requires an eligible rating source", 400);
    const enteredRating = input.manualPairingRating ?? input.pairingRating ?? input.elo ?? input.rating;
    if (!policy.allowUnrated && (typeof enteredRating !== "number" || !Number.isFinite(enteredRating) || enteredRating < 100 || enteredRating > 4000)) {
      throw new RegistrationError("manual_rating_required", "Enter a manual rating between 100 and 4000", 400);
    }
    // A client key (or legacy stable player ID) distinguishes identical display names.
    const key = registrationKey ?? (typeof input.id === "string" ? input.id : String(input.username));
    const handle = `manual-${createHash("sha256").update(key).digest("hex").slice(0, 32)}`;
    player = { ...player, username: handle, name,
      elo: policy.allowUnrated ? 1200 : enteredRating, pairingRating: policy.allowUnrated ? 1200 : enteredRating,
      ratingSource: policy.allowUnrated ? "default" : "manual",
      ...(policy.allowUnrated ? { manualPairingRating: undefined } : { manualPairingRating: enteredRating }),
    };
    delete player.platform;
  } else {
    const provider = input.platform === "lichess" ? "lichess" : input.platform === undefined || input.platform === "chesscom" ? "chesscom" : null;
    if (!provider || !policy.providers.includes(provider)) throw new RegistrationError("rating_policy_mismatch", "Use a rating source permitted by this event", 400);
    player.platform = provider;
  }
  // Registration never imports participant-supplied scores, withdrawals or check-in claims.
  return { ...player, id: typeof input.id === "string" && input.id ? input.id : nanoid(),
    ...(registrationKey ? { registrationKey } : {}), name: name || String(player.username),
    country: typeof input.country === "string" ? input.country : "", points: 0, wins: 0, draws: 0, losses: 0, buchholz: 0,
    colorHistory: [], joinedAt: Date.now(), withdrawn: false, withdrawnAt: undefined,
    checkedIn: false, registrationStatus: "registered" };
}

function receipt(player: RosterPlayer, alreadyRegistered: boolean, count: number, state: TournamentDocument) {
  const registrationStatus = player.registrationStatus === "checked_in" || player.checkedIn === true ? "checked_in" : "registered";
  const rounds = Array.isArray(state.rounds) ? state.rounds as Array<{ number?: number; games?: Array<{ whiteId?: string; blackId?: string }> }> : [];
  const hasBoard = rounds.find((round) => round.number === state.currentRound)?.games?.some((game) => game.whiteId === player.id || game.blackId === player.id);
  return { ok: true as const, player, registrationStatus, alreadyRegistered, count,
    nextAction: hasBoard ? "view_my_board" : "waiting_for_pairings" };
}

export function createTournamentPlayerHandler(options: {
  onRegistered?: (tournamentId: string, player: RosterPlayer) => void;
  warmCache?: (usernames: string[]) => Promise<unknown>;
} = {}): RequestHandler {
  return async (req, res) => {
    const id = req.params.id;
    const { player, registrationKey } = req.body as { player: RosterPlayer; registrationKey?: string };
    if (!id || !player || typeof player.username !== "string" || !player.username.trim()) return res.status(400).json({ error: "Player username cannot be empty" });
    try {
      const db = await getDb();
      const result = await db.transaction(async (tx) => {
        // Non-locking existence lookup never writes an anchor for unknown event IDs.
        const [known] = await tx.select().from(userTournaments).where(eq(userTournaments.tournamentId, id)).limit(1);
        const [knownState] = await tx.select().from(tournamentState).where(eq(tournamentState.tournamentId, id)).limit(1);
        if (!known && !knownState) throw new RegistrationError("tournament_not_found", "Tournament not found. Check the invite code.", 404);
        const legacyMetadata = known ?? { tournamentId: id, name: id, venue: null, date: null, format: null, rounds: null, maxPlayers: null, inviteCode: null, customSlug: null, status: null, createdAt: new Date() };
        const initial = knownState ? undefined : initialTournamentDocument(canonicalTournamentConfig(legacyMetadata, {}), known?.status ?? "registration");
        const stateRow = await lockTournament(tx, id, initial);
        if (!stateRow) throw new RegistrationError("tournament_not_found", "Tournament state is unavailable", 404);
        const [currentMetadata] = await tx.select().from(userTournaments).where(eq(userTournaments.tournamentId, id)).limit(1).for("update");
        const metadata: TournamentMetadata = currentMetadata ?? legacyMetadata;
        const state = parseTournamentDocument(stateRow.stateJson);
        const rows = await tx.select().from(tournamentPlayers).where(eq(tournamentPlayers.tournamentId, id)).for("update");
        const registrations = parseRegisteredPlayers(rows);
        const roster = mergeTournamentRoster(state.players, registrations);
        const config = canonicalTournamentConfig(metadata, state);
        // Identity recovery precedes policy/closed/full validation, even after event completion.
        const candidate = { ...player, username: String(player.username).trim().toLowerCase(), ...(registrationKey ? { registrationKey } : {}) };
        const existing = roster.find((saved) => sameRosterPlayer(saved, candidate));
        if (existing) return receipt(existing, true, roster.length, state);
        if (tournamentLifecycle(metadata, state) !== "registration") throw new RegistrationError("registration_closed", "Tournament registration is closed");
        if (config.maxPlayers > 0 && roster.length >= config.maxPlayers) throw new RegistrationError("registration_full", "Tournament registration is full");
        const canonicalPlayer = preparePlayer(player, registrationKey, getTournamentRegistrationPolicy(config));
        // Legacy manual handles can have changed shape; key-normalized identity gets a second immutable lookup.
        const normalizedExisting = roster.find((saved) => sameRosterPlayer(saved, canonicalPlayer));
        if (normalizedExisting) return receipt(normalizedExisting, true, roster.length, state);
        await tx.insert(tournamentPlayers).values({ id: nanoid(), tournamentId: id, username: databasePlayerIdentity(canonicalPlayer), playerJson: JSON.stringify(canonicalPlayer) });
        const nextState = { ...state, players: [...roster, canonicalPlayer] };
        await tx.update(tournamentState).set({ stateJson: JSON.stringify(nextState), revision: stateRow.revision + 1, updatedAt: new Date() }).where(eq(tournamentState.tournamentId, id));
        return receipt(canonicalPlayer, false, roster.length + 1, nextState);
      });
      if (!result.alreadyRegistered) options.onRegistered?.(id, result.player);
      res.setHeader("Cache-Control", "no-store");
      res.json(result);
      if (!result.alreadyRegistered && result.player.platform === "chesscom" && result.player.ratingSource !== "manual") void options.warmCache?.([String(result.player.username)]).catch(() => {});
    } catch (error) {
      if (error instanceof RegistrationError) return res.status(error.status).json({ error: error.code, message: error.message });
      logger.error("[players] POST error:", error);
      return res.status(500).json({ error: "Database error" });
    }
  };
}
