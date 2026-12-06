import type { RequestHandler } from "express";
import { eq } from "drizzle-orm";
import { getTokenPayload } from "./authCore.js";
import { getDb } from "./db.js";
import { tournamentPlayers, tournamentState, userTournaments } from "../shared/schema.js";
import { lockTournament, mergeTournamentRoster, parseRegisteredPlayers, sameRosterPlayer, type RosterPlayer } from "./tournamentRoster.js";
import { parseTournamentDocument } from "./tournamentConfig.js";
import { RegistrationError } from "./tournamentRegistration.js";
import { logger } from "./logger.js";

export function createTournamentPlayerRemovalHandler(onRemoved?: (id: string) => void): RequestHandler {
  return async (req, res) => {
    const actor = getTokenPayload(req)?.sub;
    if (!actor) return res.status(401).json({ error: "Not authenticated" });
    const { id, username } = req.params;
    const playerId = typeof req.query.playerId === "string" ? req.query.playerId : undefined;
    const platform = typeof req.query.platform === "string" ? req.query.platform : undefined;
    if (!id || !username) return res.status(400).json({ error: "Missing params" });
    try {
      const db = await getDb();
      const result = await db.transaction(async (tx) => {
        const stateRow = await lockTournament(tx, id);
        const [owner] = await tx.select().from(userTournaments).where(eq(userTournaments.tournamentId, id)).limit(1).for("update");
        if (!owner) throw new RegistrationError("tournament_not_found", "Tournament not found", 404);
        if (owner.userId !== actor) throw new RegistrationError("not_authorized", "Not the tournament owner", 403);
        const state = parseTournamentDocument(stateRow?.stateJson);
        const rows = await tx.select().from(tournamentPlayers).where(eq(tournamentPlayers.tournamentId, id)).for("update");
        const registrations = parseRegisteredPlayers(rows);
        const roster = mergeTournamentRoster(state.players, registrations);
        const candidates = roster.filter((player) => playerId ? player.id === playerId : String(player.username).toLowerCase() === username.toLowerCase().trim()
          && (!platform || (player.platform ?? "chesscom") === platform));
        if (candidates.length > 1) throw new RegistrationError("ambiguous_player", "Specify playerId or platform to remove this participant", 400);
        const target = candidates[0];
        if (!target) return { ok: true, removed: false };
        for (let index = 0; index < rows.length; index++) if (sameRosterPlayer(registrations[index], target)) await tx.delete(tournamentPlayers).where(eq(tournamentPlayers.id, rows[index].id));
        const rounds = Array.isArray(state.rounds) ? state.rounds as Array<{ games?: Array<{ whiteId?: string; blackId?: string }> }> : [];
        const hasHistory = rounds.some((round) => round.games?.some((game) => game.whiteId === target.id || game.blackId === target.id));
        const players = hasHistory ? roster.map((player): RosterPlayer => sameRosterPlayer(player, target) ? { ...player, withdrawn: true, withdrawnAt: new Date().toISOString() } : player)
          : roster.filter((player) => !sameRosterPlayer(player, target));
        if (stateRow) await tx.update(tournamentState).set({ stateJson: JSON.stringify({ ...state, players }), revision: stateRow.revision + 1, updatedAt: new Date() }).where(eq(tournamentState.tournamentId, id));
        return { ok: true, removed: true, withdrawn: hasHistory };
      });
      onRemoved?.(id);
      return res.json(result);
    } catch (error) {
      if (error instanceof RegistrationError) return res.status(error.status).json({ error: error.code, message: error.message });
      logger.error("[players] DELETE error:", error);
      return res.status(500).json({ error: "Database error" });
    }
  };
}
