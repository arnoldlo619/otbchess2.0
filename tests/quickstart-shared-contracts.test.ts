import { describe, expect, it } from "vitest";
import { isDemoInvite, parseTournamentInvite } from "../shared/tournamentInvite";
import { getTournamentRegistrationPolicy } from "../shared/tournamentRegistration";

const preview = "https://3000-example.manus.computer";
describe("lossless tournament invite parsing", () => {
  it.each([
    "AB-CD_E7", "  AB-CD_E7  ", "\nAB-CD_E7\t",
    "https://chessotb.club/join/AB-CD_E7",
    "https://www.chessotb.club/join/AB-CD_E7?source=qr",
    "https://chessotb.manus.space/join/AB-CD_E7",
    "https://otbchess-ui-j6fsdorm.manus.space/join/AB-CD_E7",
    `${preview}/join/AB-CD_E7`, "/join/AB-CD_E7", "/join/AB-CD_E7/",
    "https://chessotb.club/join/AB%2DCD%5FE7?t=legacy",
  ])("resolves %s to the same full segment", value => {
    expect(parseTournamentInvite(value, preview)).toBe("AB-CD_E7");
  });
  it("preserves legacy slugs, exact case, and the full supported segment", () => {
    expect(parseTournamentInvite("Spring-Open_2026")).toBe("Spring-Open_2026");
    expect(parseTournamentInvite(`https://chessotb.club/join/${"x".repeat(80)}`)).toHaveLength(80);
    expect(parseTournamentInvite("x".repeat(81))).toBeNull();
    expect(isDemoInvite(parseTournamentInvite(" otb2026 ")!)).toBe(true);
    expect(isDemoInvite("OTB2026X")).toBe(false);
  });
  it.each([
    "", "AB CD_E7", "AB.CD", "AB/CD", "AB?CD", "https://evil.example/join/AB-CD_E7",
    "https://chessotb.club.evil.example/join/AB-CD_E7", "https://evil.manus.space/join/AB-CD_E7",
    "https://chessotb.club:444/join/AB-CD_E7", "https://user:pass@chessotb.club/join/AB-CD_E7",
    "javascript:alert(1)", "//evil.example/join/AB-CD_E7", "/other/AB-CD_E7",
    "/join/AB-CD_E7/extra", "/join/AB%2FCD", "/join/%", "/join/AB%252DCD",
    "https://chessotb.club/join/AB\nCD",
  ])("rejects invalid or foreign payload without stripping: %s", value => {
    expect(parseTournamentInvite(value, preview)).toBeNull();
  });
});

describe("event-derived registration policy", () => {
  it("uses existing Chess.com defaults and the selected rating category", () => {
    expect(getTournamentRegistrationPolicy()).toEqual({ ratingSystem: "chess.com", ratingType: "rapid", providers: ["chesscom"], allowManualRating: true, allowUnrated: false });
    expect(getTournamentRegistrationPolicy({ ratingSystem: "chess.com", ratingType: "blitz" }).ratingType).toBe("blitz");
  });
  it("restricts providers to the event source while preserving manual fallback", () => {
    expect(getTournamentRegistrationPolicy({ ratingSystem: "lichess" })).toMatchObject({ providers: ["lichess"], allowManualRating: true, allowUnrated: false });
    expect(getTournamentRegistrationPolicy({ ratingSystem: "fide" })).toMatchObject({ providers: [], allowManualRating: true, allowUnrated: false });
  });
  it("permits name-only unrated entry only for an unrated event", () => {
    expect(getTournamentRegistrationPolicy({ ratingSystem: "unrated" })).toMatchObject({ providers: [], allowManualRating: false, allowUnrated: true });
    expect(getTournamentRegistrationPolicy({ ratingSystem: "unknown" }).allowUnrated).toBe(false);
  });
});
