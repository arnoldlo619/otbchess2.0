import { getTournamentRegistrationPolicy, type TournamentRegistrationPolicy } from "@shared/tournamentRegistration";
import { authFetch } from "./apiFetch";
import { encodeMetaParam } from "./base64";
import { resolveChessComRating } from "./chessComPlayerPayload";
import type { TournamentConfig } from "./tournamentRegistry";
import type { Player } from "./tournamentData";
import type { RegistrationAcknowledgment } from "./registrationStore";

type Platform = "chesscom" | "lichess";
export function parseManualRating(value: string): number | null {
  if (!value.trim()) return null;
  const rating = Number(value);
  return Number.isInteger(rating) && rating >= 100 && rating <= 3500 ? rating : null;
}
export function isRateLimitError(message: string): boolean {
  return /\b429\b|rate[ -]?limit|too many requests/i.test(message);
}
export function createManualJoinProfile(username: string, name: string, rating: number, platform: Platform) {
  return { username: username.trim(), name: name.trim() || username.trim(), rapid: rating, blitz: rating,
    bullet: rating, classical: rating, elo: rating, platform, manualRating: true as const };
}
/** Compatibility helper; the live flow uses a persisted request-derived handle. */
export function createManualJoinUsername(name: string, suffix = globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36)): string {
  const slug = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24) || "player";
  return `manual-${slug}-${suffix}`;
}
export function pickRating(profile: { rapid: number; blitz: number; bullet: number; daily?: number; elo?: number }, ratingType: "rapid" | "blitz" = "rapid") {
  return resolveChessComRating(profile, ratingType);
}
export function formatJoinDate(value?: string): string {
  if (!value) return "Date to be announced";
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T12:00:00`) : new Date(value);
  if (Number.isNaN(parsed.getTime())) return "Date to be announced";
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).format(parsed);
}
export function encodeEmbeddedMeta(meta: object): string {
  return encodeMetaParam(meta as Record<string, unknown>);
}
export interface ServerJoinResolution {
  tournamentId: string;
  name: string;
  venue?: string | null;
  format?: string | null;
  rounds?: number | null;
  date?: string | null;
  inviteCode?: string | null;
  customSlug?: string | null;
  status?: string | null;
  maxPlayers?: number | null;
  timeBase?: number | null;
  timeIncrement?: number | null;
  timePreset?: string | null;
  ratingSystem?: string | null;
  ratingType?: string | null;
  playerCount?: number;
  count?: number;
  registrationPolicy?: TournamentRegistrationPolicy;
  config?: Partial<TournamentConfig>;
}
export function configFromServerResolution(data: ServerJoinResolution, fallbackCode: string): TournamentConfig {
  const settings = { ...data.config, ...data };
  const policy = data.registrationPolicy ?? getTournamentRegistrationPolicy(settings);
  const timeBase = settings.timeBase ?? 10;
  const timeIncrement = settings.timeIncrement ?? 5;
  return {
    ...data.config,
    id: data.tournamentId,
    inviteCode: data.inviteCode ?? fallbackCode,
    directorCode: "",
    name: data.name,
    venue: data.venue ?? "",
    date: data.date ?? "",
    description: data.config?.description ?? "",
    format: (data.format ?? data.config?.format ?? "swiss") as TournamentConfig["format"],
    rounds: data.rounds ?? data.config?.rounds ?? 5,
    maxPlayers: settings.maxPlayers && settings.maxPlayers > 0 ? settings.maxPlayers : 16,
    timeBase,
    timeIncrement,
    timePreset: settings.timePreset || `${timeBase}+${timeIncrement}`,
    ratingSystem: policy.ratingSystem,
    ratingType: policy.ratingType,
    customSlug: data.customSlug ?? undefined,
    createdAt: data.config?.createdAt ?? new Date().toISOString(),
  };
}
export type RegistrationIssue = "full" | "duplicate" | "closed" | "invalid" | "network" | "rate_limited" | "ineligible";
export function getRegistrationIssuePresentation(type: RegistrationIssue, retryAfterSeconds?: number): { title: string; message: string; tone: "amber" | "blue" | "red" } {
  if (type === "full") return { title: "Tournament Full", message: "This tournament has reached its player limit. Ask the director to increase the cap.", tone: "amber" };
  if (type === "duplicate") return { title: "Already Registered", message: "This online account is already registered. Use your existing registration to view pairings.", tone: "blue" };
  if (type === "closed") return { title: "Registration Closed", message: "This tournament is not accepting new players. You can still follow pairings and results.", tone: "amber" };
  if (type === "invalid") return { title: "Tournament Not Found", message: "This invite is invalid. Ask the director to share a new one, or check the complete code.", tone: "red" };
  if (type === "ineligible") return { title: "Check Your Rating", message: "This entry does not meet the tournament rating policy. Edit your details or ask the director for help.", tone: "amber" };
  if (type === "rate_limited") return { title: "Too Many Attempts", message: `Please wait ${Math.max(1, retryAfterSeconds ?? 60)} seconds, then try again. Your information is still here.`, tone: "amber" };
  return { title: "Could Not Register", message: "We could not confirm the roster update. Check your connection and retry the same registration; your details are saved.", tone: "red" };
}
export type RegistrationSyncResult =
  | { success: true; acknowledgment: RegistrationAcknowledgment }
  | { success: false; reason: RegistrationIssue; retryAfterSeconds?: number };

export async function postPlayerToServer(tournamentId: string, player: Player, registrationKey?: string): Promise<RegistrationSyncResult> {
  try {
    const response = await authFetch(`/api/tournament/${encodeURIComponent(tournamentId)}/players`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ player, registrationKey }),
      signal: AbortSignal.timeout(20_000),
    });
    const payload = await response.json().catch(() => ({})) as Partial<RegistrationAcknowledgment> & { ok?: boolean; error?: string };
    if (response.ok && payload.ok && payload.player?.id && payload.player.username &&
      (payload.registrationStatus === "registered" || payload.registrationStatus === "checked_in")) {
      return { success: true, acknowledgment: {
        player: payload.player,
        registrationStatus: payload.registrationStatus,
        alreadyRegistered: payload.alreadyRegistered === true,
        count: payload.count,
        nextAction: payload.nextAction,
      } };
    }
    if (response.status === 429) {
      const retryAfter = Number(response.headers.get("Retry-After"));
      return { success: false, reason: "rate_limited", retryAfterSeconds: Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(300, retryAfter) : 60 };
    }
    if (response.status === 409 && payload.error === "registration_closed") return { success: false, reason: "closed" };
    if (response.status === 409 && (payload.error === "registration_full" || payload.error === "tournament_full")) return { success: false, reason: "full" };
    if (response.status === 409) return { success: false, reason: "duplicate" };
    if (response.status === 404) return { success: false, reason: "invalid" };
    if (response.status === 400 || response.status === 422) return { success: false, reason: "ineligible" };
    return { success: false, reason: "network" };
  } catch { return { success: false, reason: "network" }; }
}
