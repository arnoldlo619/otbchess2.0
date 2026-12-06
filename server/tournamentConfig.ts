import { z } from "zod";
import type { TournamentConfig } from "../client/src/lib/tournamentRegistry.js";
import { getTournamentRegistrationPolicy } from "../shared/tournamentRegistration.js";
import type { UserTournament } from "../shared/schema.js";

const format = z.enum(["swiss", "doubleswiss", "roundrobin", "elimination", "swiss_elim", "quads"]);
const positive = z.number().int().min(1).max(10000);
const text = (length: number) => z.string().max(length);
const nullableText = (length: number) => text(length).nullable().optional();
export const tournamentConfigSchema = z.object({
  id: z.string().min(1).max(255).regex(/^[a-zA-Z0-9_-]+$/),
  inviteCode: z.string().min(1).max(20).regex(/^[a-zA-Z0-9_-]+$/),
  entryMode: z.enum(["quickstart", "schedule", "large_event", "brackets", "quads"]).optional(),
  directorCode: text(100), name: z.string().trim().min(1).max(255),
  venue: text(255), date: text(20), description: text(5000), format,
  rounds: positive, swissPhaseRounds: positive.optional(), swissRounds: positive.optional(), elimCutoff: positive.optional(),
  maxPlayers: positive, timeBase: z.number().min(0.1).max(1440), timeIncrement: z.number().int().min(0).max(600),
  timePreset: text(100), ratingSystem: z.enum(["chess.com", "lichess", "fide", "unrated"]),
  ratingType: z.enum(["rapid", "blitz"]).optional(), createdAt: text(50), ownerId: z.number().nullable().optional(),
  clubId: nullableText(100), clubName: nullableText(255), customSlug: nullableText(80), coverImageUrl: nullableText(10000),
  paymentVenmo: nullableText(200), paymentCashapp: nullableText(200), paymentPaypal: nullableText(200),
  paymentVenmoEnabled: z.boolean().optional(), paymentCashappEnabled: z.boolean().optional(), paymentPaypalEnabled: z.boolean().optional(),
  paymentVenmoQrUrl: nullableText(10000), paymentCashappQrUrl: nullableText(10000), paymentPaypalQrUrl: nullableText(10000),
  paymentInstructions: nullableText(2000), paymentMethodOrder: z.array(z.enum(["venmo", "cashapp", "paypal"])).max(3).nullable().optional(),
  quadRatingSource: z.enum(["otb", "rapid", "blitz", "manual", "best_available"]).optional(),
  quadRemainderHandling: z.enum(["bottom_swiss", "expand_last_quad"]).optional(),
  quadColorAssignment: z.enum(["deterministic", "random", "balanced"]).optional(), quadTiebreakOrder: z.array(text(80)).max(20).optional(),
  parentBracketGroupId: nullableText(100), bracketLabel: nullableText(100), bracketOrder: z.number().int().min(0).max(10000).nullable().optional(),
  isBracketParent: z.boolean().optional(), bracketGroupId: nullableText(100),
}).refine((value) => Buffer.byteLength(JSON.stringify(value), "utf8") <= 45000, "Configuration is too large");

export const createTournamentSchema = z.object({
  tournamentId: z.string().min(1).max(255).regex(/^[a-zA-Z0-9_-]+$/), name: z.string().trim().min(1).max(255),
  venue: text(255).optional(), date: text(20).optional(), format: format.optional(), rounds: positive.optional(), maxPlayers: positive.optional(),
  inviteCode: z.string().min(1).max(20).regex(/^[a-zA-Z0-9_-]+$/).optional(),
  status: z.enum(["registration", "in_progress", "paused", "completed"]).optional(),
  swissPhaseRounds: positive.optional(), swissRounds: positive.optional(), elimCutoff: positive.optional(),
  config: tournamentConfigSchema.optional(),
}).refine((value) => !value.config || value.config.id === value.tournamentId, "Configuration tournament ID does not match")
  .refine((value) => !value.config || !value.inviteCode || value.config.inviteCode === value.inviteCode, "Configuration invite code does not match");
export type CreateTournamentInput = z.infer<typeof createTournamentSchema>;
export type TournamentDocument = Record<string, unknown>;
export type TournamentMetadata = Pick<UserTournament, "tournamentId" | "name" | "venue" | "date" | "format" | "rounds" | "maxPlayers" | "inviteCode" | "status" | "customSlug" | "createdAt">;

export function parseTournamentDocument(json?: string | null): TournamentDocument {
  if (!json) return {};
  const parsed: unknown = JSON.parse(json);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Invalid persisted tournament state");
  return parsed as TournamentDocument;
}

export function configForCreation(input: CreateTournamentInput, inviteCode: string): TournamentConfig {
  const config: TournamentConfig = input.config ?? {
    id: input.tournamentId, name: input.name, inviteCode, directorCode: "", venue: input.venue ?? "", date: input.date ?? "", description: "",
    format: input.format ?? "swiss", rounds: input.rounds ?? 5, maxPlayers: input.maxPlayers ?? 16,
    timeBase: 10, timeIncrement: 5, timePreset: "10+5", ratingSystem: "chess.com", ratingType: "rapid", createdAt: new Date().toISOString(),
    ...(input.swissPhaseRounds ? { swissPhaseRounds: input.swissPhaseRounds } : {}),
    ...(input.swissRounds ? { swissRounds: input.swissRounds } : {}), ...(input.elimCutoff ? { elimCutoff: input.elimCutoff } : {}),
  };
  return normalizeConfig(config);
}
function normalizeConfig(config: TournamentConfig): TournamentConfig {
  if (config.format === "quads") return { ...config, rounds: 3, quadRatingSource: config.quadRatingSource ?? config.ratingType ?? "rapid" };
  if (config.format === "swiss_elim" && config.swissPhaseRounds) return { ...config, rounds: config.swissPhaseRounds, swissRounds: config.swissPhaseRounds };
  return config;
}

export function initialTournamentDocument(config: TournamentConfig, status = "registration"): TournamentDocument {
  // Director codes are a device-local UI secret, not server ownership credentials.
  // Never place them in the publicly readable director-state JSON.
  const publicConfig = { ...config, directorCode: "" };
  return {
    tournamentId: config.id, tournamentName: config.name, format: config.format, totalRounds: config.rounds,
    players: [], rounds: [], currentRound: 0, status, roundMinutes: 25, config: publicConfig,
    timeBase: config.timeBase, timeIncrement: config.timeIncrement, timePreset: config.timePreset,
    ratingSystem: config.ratingSystem, ratingType: config.ratingType ?? "rapid", maxPlayers: config.maxPlayers,
    ...(config.format === "swiss_elim" ? { swissRounds: config.swissRounds ?? config.rounds, elimPhase: "swiss", ...(config.elimCutoff ? { elimCutoff: config.elimCutoff } : {}) } : {}),
    ...(config.format === "quads" ? { quadSettings: { ratingSource: config.quadRatingSource ?? config.ratingType ?? "rapid", ratingType: config.ratingType ?? "rapid", remainderHandling: config.quadRemainderHandling ?? "bottom_swiss", colorAssignment: config.quadColorAssignment ?? "deterministic", ...(config.quadTiebreakOrder ? { tiebreakOrder: config.quadTiebreakOrder } : {}) } } : {}),
  };
}

/** Legacy events derive from saved state, then registry metadata, then audited defaults. */
export function canonicalTournamentConfig(metadata: TournamentMetadata, state: TournamentDocument): TournamentConfig {
  const saved = state.config && typeof state.config === "object" ? state.config as Partial<TournamentConfig> : {};
  const defaults = configForCreation({ tournamentId: metadata.tournamentId, name: metadata.name }, metadata.inviteCode ?? metadata.tournamentId.slice(0, 20));
  const fields = Object.fromEntries(["timeBase", "timeIncrement", "timePreset", "ratingSystem", "ratingType", "maxPlayers", "swissRounds", "elimCutoff"].flatMap((key) => state[key] === undefined ? [] : [[key, state[key]]]));
  return normalizeConfig({
    ...defaults, ...saved, ...fields, id: metadata.tournamentId, inviteCode: metadata.inviteCode ?? saved.inviteCode ?? defaults.inviteCode, directorCode: "",
    name: typeof state.tournamentName === "string" ? state.tournamentName : saved.name ?? metadata.name,
    venue: saved.venue ?? metadata.venue ?? "", date: saved.date ?? metadata.date ?? "", customSlug: metadata.customSlug ?? saved.customSlug,
    format: (state.format ?? saved.format ?? metadata.format ?? "swiss") as TournamentConfig["format"],
    rounds: Number(saved.rounds ?? metadata.rounds ?? state.totalRounds ?? 5), maxPlayers: Number(state.maxPlayers ?? saved.maxPlayers ?? metadata.maxPlayers ?? 16),
    createdAt: saved.createdAt ?? metadata.createdAt?.toISOString?.() ?? defaults.createdAt,
  });
}

export function tournamentLifecycle(metadata: Pick<TournamentMetadata, "status">, state: TournamentDocument): string {
  // A stale registry must not reopen an already-started or completed saved event.
  if (typeof state.status === "string" && state.status !== "registration") return state.status;
  return metadata.status ?? (typeof state.status === "string" ? state.status : "registration");
}

export function registrationProjection(metadata: TournamentMetadata, state: TournamentDocument, count: number) {
  const config = canonicalTournamentConfig(metadata, state);
  const status = tournamentLifecycle(metadata, state);
  return { ...config, tournamentId: config.id, config, status, count, playerCount: count,
    registrationOpen: status === "registration", registrationFull: count >= config.maxPlayers,
    registrationPolicy: getTournamentRegistrationPolicy(config) };
}
