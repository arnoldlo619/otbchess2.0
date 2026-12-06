export type TournamentRatingSystem = "chess.com" | "lichess" | "fide" | "unrated";
export type RegistrationProvider = "chesscom" | "lichess";

export interface TournamentRegistrationPolicy {
  ratingSystem: TournamentRatingSystem;
  ratingType: "rapid" | "blitz";
  providers: RegistrationProvider[];
  allowManualRating: boolean;
  allowUnrated: boolean;
}

/** Derive policy from saved event settings, not the participant's entry route. */
export function getTournamentRegistrationPolicy(input: {
  ratingSystem?: string | null;
  ratingType?: string | null;
} = {}): TournamentRegistrationPolicy {
  const source = input.ratingSystem?.toLowerCase();
  const ratingSystem: TournamentRatingSystem = source === "lichess" || source === "fide" || source === "unrated"
    ? source : "chess.com";
  return {
    ratingSystem,
    ratingType: input.ratingType === "blitz" ? "blitz" : "rapid",
    providers: ratingSystem === "chess.com" ? ["chesscom"] : ratingSystem === "lichess" ? ["lichess"] : [],
    // Existing online-rated events support a manual pairing-rating fallback.
    allowManualRating: ratingSystem !== "unrated",
    allowUnrated: ratingSystem === "unrated",
  };
}
