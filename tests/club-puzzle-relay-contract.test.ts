import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { canonicalizeClubEventType, parseClubEventType } from "../shared/clubEventTypes";

const dashboard = readFileSync("client/src/pages/ClubDashboard.tsx", "utf8");
const picker = readFileSync("client/src/components/club/ClubEventTypePicker.tsx", "utf8");
const meetup = readFileSync("client/src/pages/MeetupEventPage.tsx", "utf8");
const clubsRoutes = readFileSync("server/clubs.ts", "utf8");
const schema = readFileSync("shared/schema.ts", "utf8");

function relayRoute(method: "get" | "post", suffix = "") {
  const start = clubsRoutes.indexOf(`clubsRouter.${method}("/:id/events/:eventId/puzzle-relay${suffix}"`);
  expect(start).toBeGreaterThan(-1);
  const end = clubsRoutes.indexOf("\n});", start);
  expect(end).toBeGreaterThan(start);
  return clubsRoutes.slice(start, end);
}

describe("Club Puzzle Relay retirement contracts", () => {
  it("removes relay creation controls and active gameplay from the club UI without changing supported entry points", () => {
    expect(dashboard).toContain("<ClubEventTypePicker");
    expect(picker).toContain('title: "Club Meetup"');
    expect(picker).toContain('title: "Club Tournament"');
    for (const source of [dashboard, picker]) {
      expect(source).not.toContain('setSelectedEventType("puzzle_relay")');
      expect(source).not.toContain('id="puzzle-relay-teams"');
      expect(source).not.toContain('aria-label="Puzzle Relay difficulty"');
    }
    expect(picker).not.toMatch(/Puzzle Relay|puzzle_relay/);
    expect(meetup).not.toMatch(/import.*PuzzleRelaySession|<PuzzleRelaySession\b/);
    expect(meetup).not.toMatch(/puzzle-relay\/(?:start|attempt)/);
  });

  it("rejects new relay creation before inserting a record while keeping director authorization", () => {
    const createStart = clubsRoutes.indexOf('clubsRouter.post("/:id/events",');
    const createEnd = clubsRoutes.indexOf('/** DELETE /api/clubs/:id/events/:eventId */', createStart);
    expect(createStart).toBeGreaterThan(-1);
    expect(createEnd).toBeGreaterThan(createStart);
    const createRoute = clubsRoutes.slice(createStart, createEnd);
    expect(createRoute).toContain('if (!isOwner && !isDirector) { res.status(403)');
    expect(createRoute).toMatch(/if \(parseClubEventType\(body\.eventType\) === "puzzle_relay"\)\s*\{\s*res\.status\(410\)\.json\(\{ error: PUZZLE_RELAY_RETIRED_MESSAGE \}\);\s*return;/);
    expect(createRoute.indexOf('res.status(403)')).toBeLessThan(createRoute.indexOf('res.status(410)'));
    expect(createRoute.indexOf('res.status(410)')).toBeLessThan(createRoute.indexOf('await db.insert(clubEvents)'));
    expect(clubsRoutes).toContain('Puzzle Relay is no longer available. Create a Club Meetup or Club Tournament instead.');
  });

  it.each(["/start", "/attempt"])("returns retired status for %s after authenticating club access, without session mutation", (suffix) => {
    const route = relayRoute("post", suffix);
    expect(route).toContain("requireFullAuth");
    expect(route).toContain("const access = await getAuthorizedClub(req, res, req.params.id)");
    expect(route).toContain("if (!access) return;");
    expect(route).toContain("res.status(410).json({ error: PUZZLE_RELAY_RETIRED_MESSAGE })");
    expect(route.indexOf("if (!access) return;")).toBeLessThan(route.indexOf("res.status(410)"));
    expect(route).not.toMatch(/\.(?:insert|update|delete)\(/);
  });

  it("preserves authorized historical session reads, metadata and stored relay schema", () => {
    const readRoute = relayRoute("get");
    expect(readRoute).toContain("requireFullAuth");
    expect(readRoute).toContain("getAuthorizedClub(req, res, req.params.id)");
    expect(readRoute).toContain("if (!access) return;");
    expect(readRoute).toContain('canonicalizeClubEventType(event.eventType, event.tournamentId) !== "puzzle_relay"');
    expect(readRoute).toContain("getPuzzleRelaySessionPayload(access.db, session)");
    expect(readRoute).not.toContain("res.status(410)");
    expect(readRoute).not.toMatch(/\.(?:insert|update|delete)\(/);
    expect(parseClubEventType("puzzle_relay")).toBe("puzzle_relay");
    expect(canonicalizeClubEventType("puzzle_relay")).toBe("puzzle_relay");
    expect(clubsRoutes).toContain("puzzleRelayTeams: row.puzzleRelayTeams ?? null");
    expect(clubsRoutes).toContain("puzzleRelayDifficulty: row.puzzleRelayDifficulty ?? null");
    for (const table of ["clubPuzzleRelaySessions", "clubPuzzleRelayTeams", "clubPuzzleRelayTeamMembers"]) {
      expect(schema).toContain(`export const ${table} = mysqlTable(`);
    }
  });
});
