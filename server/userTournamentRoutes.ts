/** User-owned tournament registry and public join-link resolution routes. */
import { Router } from "express";
import { and, eq, ne, or, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { getDb } from "./db.js";
import { tournamentPlayers, tournamentState, userTournaments } from "../shared/schema.js";
import { logger } from "./logger.js";
import { getRequestToken, getTokenPayload } from "./authCore.js";
import { canonicalTournamentConfig, configForCreation, createTournamentSchema, initialTournamentDocument, parseTournamentDocument, registrationProjection } from "./tournamentConfig.js";
import { lockTournament, mergeTournamentRoster, parseRegisteredPlayers } from "./tournamentRoster.js";

class TournamentOwnershipError extends Error {}

function requireUserId(req: import("express").Request, res: import("express").Response): string | null {
  if (!getRequestToken(req)) {
    res.status(401).json({ error: "Not authenticated" });
    return null;
  }
  const payload = getTokenPayload(req);
  if (!payload) {
    res.status(401).json({ error: "Invalid or expired token" });
    return null;
  }
  return payload.sub;
}

export function createUserTournamentRouter(): Router {
  const router = Router();

  router.get("/user/tournaments", async (req, res) => {
    const userId = requireUserId(req, res);
    if (!userId) return;
    try {
      const db = await getDb();
      const tournaments = await db.select().from(userTournaments)
        .where(eq(userTournaments.userId, userId))
        .orderBy(userTournaments.createdAt);
      return res.json({ tournaments });
    } catch (error) {
      logger.error("[user-tournaments] list error:", error);
      return res.status(500).json({ error: "Failed to fetch tournaments" });
    }
  });

  router.post("/user/tournaments", async (req, res) => {
    const userId = requireUserId(req, res);
    if (!userId) return;
    const parsed = createTournamentSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Invalid tournament configuration", issues: parsed.error.issues });
    const input = parsed.data;
    const { tournamentId } = input;
    try {
      const db = await getDb();
      const result = await db.transaction(async (tx) => {
        const proposed = configForCreation(input, input.config?.inviteCode ?? input.inviteCode ?? nanoid(8).toUpperCase());
        proposed.ownerId = /^\d+$/.test(userId) ? Number(userId) : null;
        // PK insert-if-absent is also safe when concurrent requests see no registry row.
        // A no-op duplicate never resets an event, results, history, or revision.
        const stateRow = await lockTournament(tx, tournamentId, initialTournamentDocument(proposed, input.status));
        const [existing] = await tx.select().from(userTournaments).where(eq(userTournaments.tournamentId, tournamentId)).limit(1).for("update");
        if (existing && existing.userId !== userId) throw new TournamentOwnershipError("Not authorised to update this tournament");
        let metadata = existing;
        if (!existing) {
          const record = { id: nanoid(), userId, tournamentId, name: proposed.name, venue: proposed.venue || null,
            date: proposed.date || null, format: proposed.format, rounds: proposed.rounds, maxPlayers: proposed.maxPlayers,
            inviteCode: proposed.inviteCode, status: input.status ?? "registration", customSlug: proposed.customSlug ?? null };
          await tx.insert(userTournaments).values(record);
          metadata = { ...record, createdAt: new Date(), isPublic: 0, startedAt: null, parentBracketGroupId: null, bracketLabel: null, bracketOrder: null };
        } else if (input.status || input.maxPlayers) {
          // Preserve legacy director metadata updates, but creation retries carrying a
          // full config never change the originally reviewed settings or lifecycle.
          if (!input.config) {
            await tx.update(userTournaments).set({ ...(input.status ? { status: input.status } : {}), ...(input.maxPlayers ? { maxPlayers: input.maxPlayers } : {}) }).where(eq(userTournaments.tournamentId, tournamentId));
            metadata = { ...existing, ...(input.status ? { status: input.status } : {}), ...(input.maxPlayers ? { maxPlayers: input.maxPlayers } : {}) };
          }
        }
        const state = parseTournamentDocument(stateRow!.stateJson);
        const config = canonicalTournamentConfig(metadata!, state);
        return { ok: true as const, tournamentId, inviteCode: config.inviteCode,
          config, state, revision: stateRow!.revision, alreadyCreated: !!existing };
      });
      res.setHeader("Cache-Control", "no-store");
      return res.json(result);
    } catch (error) {
      if (error instanceof TournamentOwnershipError) return res.status(403).json({ error: error.message });
      logger.error("[user-tournaments] save error:", error);
      return res.status(500).json({ error: "Failed to save tournament" });
    }
  });

  router.delete("/user/tournaments/:tournamentId", async (req, res) => {
    const userId = requireUserId(req, res);
    if (!userId) return;
    const { tournamentId } = req.params;
    if (!tournamentId) return res.status(400).json({ error: "tournamentId is required" });
    try {
      const db = await getDb();
      const [existing] = await db.select({ id: userTournaments.id, userId: userTournaments.userId })
        .from(userTournaments).where(eq(userTournaments.tournamentId, tournamentId)).limit(1);
      if (!existing) return res.status(404).json({ error: "Tournament not found" });
      if (existing.userId !== userId) return res.status(403).json({ error: "Not authorised to delete this tournament" });
      await db.delete(userTournaments).where(eq(userTournaments.tournamentId, tournamentId));
      logger.info(`[user-tournaments] Tournament ${tournamentId} deleted by user ${userId}`);
      return res.json({ ok: true });
    } catch (error) {
      logger.error("[user-tournaments] delete error:", error);
      return res.status(500).json({ error: "Failed to delete tournament" });
    }
  });

  router.patch("/user/tournaments/:tournamentId/custom-slug", async (req, res) => {
    const userId = requireUserId(req, res);
    if (!userId) return;
    const { tournamentId } = req.params;
    if (!tournamentId) return res.status(400).json({ error: "tournamentId is required" });
    const slug = ((req.body as { customSlug?: string }).customSlug ?? "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80);
    try {
      const db = await getDb();
      const [existing] = await db.select({ id: userTournaments.id, userId: userTournaments.userId })
        .from(userTournaments).where(eq(userTournaments.tournamentId, tournamentId)).limit(1);
      if (!existing) return res.status(404).json({ error: "Tournament not found" });
      if (existing.userId !== userId) return res.status(403).json({ error: "Not authorised" });
      await db.update(userTournaments).set({ customSlug: slug || null }).where(eq(userTournaments.tournamentId, tournamentId));
      return res.json({ ok: true, customSlug: slug || null });
    } catch (error) {
      logger.error("[user-tournaments] custom-slug error:", error);
      return res.status(500).json({ error: "Failed to update custom slug" });
    }
  });

  router.get("/join/resolve/:codeOrSlug", async (req, res) => {
    const { codeOrSlug } = req.params;
    if (!codeOrSlug) return res.status(400).json({ error: "codeOrSlug is required" });
    try {
      const db = await getDb();
      const [tournament] = await db.select().from(userTournaments).where(or(
        sql`lower(${userTournaments.inviteCode}) = lower(${codeOrSlug})`,
        sql`lower(${userTournaments.customSlug}) = lower(${codeOrSlug})`,
        eq(userTournaments.tournamentId, codeOrSlug),
      )).limit(1);
      if (!tournament) return res.status(404).json({ error: "Tournament not found" });
      const [stateRow] = await db.select().from(tournamentState).where(eq(tournamentState.tournamentId, tournament.tournamentId)).limit(1);
      const state = parseTournamentDocument(stateRow?.stateJson);
      const registrations = await db.select().from(tournamentPlayers).where(eq(tournamentPlayers.tournamentId, tournament.tournamentId));
      const count = mergeTournamentRoster(state.players, parseRegisteredPlayers(registrations)).length;
      res.setHeader("Cache-Control", "no-store, max-age=0");
      return res.json({ ...registrationProjection(tournament, state, count), revision: stateRow?.revision ?? 0 });
    } catch (error) {
      logger.error("[join] resolve error:", error);
      return res.status(500).json({ error: "Failed to resolve tournament" });
    }
  });

  router.get("/tournament/:tournamentId/meta", async (req, res) => {
    const { tournamentId } = req.params;
    if (!tournamentId) return res.status(400).json({ error: "tournamentId is required" });
    try {
      const db = await getDb();
      const [tournament] = await db.select({
        tournamentId: userTournaments.tournamentId,
        name: userTournaments.name,
        customSlug: userTournaments.customSlug,
        inviteCode: userTournaments.inviteCode,
      }).from(userTournaments).where(eq(userTournaments.tournamentId, tournamentId)).limit(1);
      if (!tournament) return res.status(404).json({ error: "Tournament not found" });
      return res.json(tournament);
    } catch (error) {
      logger.error("[user-tournaments] meta error:", error);
      return res.status(500).json({ error: "Failed to fetch tournament meta" });
    }
  });

  router.get("/join/check-slug/:slug", async (req, res) => {
    const { slug } = req.params;
    const exclude = (req.query.exclude as string | undefined) ?? "";
    if (!slug || slug.length < 2 || slug.length > 60) return res.json({ available: false, conflict: "Slug must be 2–60 characters" });
    if (!/^[a-z0-9][a-z0-9-]*[a-z0-9]$/.test(slug)) return res.json({ available: false, conflict: "Only lowercase letters, numbers, and hyphens allowed" });
    try {
      const db = await getDb();
      const where = exclude
        ? and(eq(userTournaments.customSlug, slug), ne(userTournaments.tournamentId, exclude))
        : eq(userTournaments.customSlug, slug);
      const [conflict] = await db.select({ tournamentId: userTournaments.tournamentId, name: userTournaments.name })
        .from(userTournaments).where(where).limit(1);
      return conflict
        ? res.json({ available: false, conflict: `Already used by "${conflict.name ?? "another tournament"}"` })
        : res.json({ available: true, conflict: null });
    } catch (error) {
      logger.error("[join] check-slug error:", error);
      return res.status(500).json({ error: "Failed to check slug availability" });
    }
  });

  return router;
}
