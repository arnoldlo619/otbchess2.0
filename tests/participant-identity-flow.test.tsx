// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { DirectorState } from "../client/src/lib/directorState";
import type { Player } from "../client/src/lib/tournamentData";
import PlayerView from "../client/src/pages/PlayerView";
import { participantIdentityFromParams, participantPlayPath } from "../client/src/lib/participantIdentity";

const runtime = vi.hoisted(() => ({ search: "", navigate: vi.fn() }));
vi.mock("wouter", () => ({
  useParams: () => ({ id: "identity-event" }),
  useSearch: () => runtime.search,
  useLocation: () => ["/tournament/identity-event/play", runtime.navigate],
  Link: ({ href, children, ...props }: React.ComponentProps<"a">) => <a href={href} {...props}>{children}</a>,
}));
vi.mock("../client/src/contexts/ThemeContext", () => ({ useTheme: () => ({ theme: "light" }) }));
vi.mock("../client/src/hooks/useAuth", () => ({ useAuth: () => ({ user: { id: "account" } }) }));
vi.mock("../client/src/hooks/usePushSubscription", () => ({ usePushSubscription: () => ({ status: "unsupported", subscribe: vi.fn(), isLoading: false }) }));
vi.mock("../client/src/components/PlayerAvatar", () => ({ PlayerAvatar: () => null }));
vi.mock("../client/src/components/PlayerProfileSheet", () => ({ PlayerProfileSheet: () => null }));
vi.mock("../client/src/components/FilmGameSheet", () => ({ FilmGameSheet: () => null }));
vi.mock("../client/src/components/AuthModal", () => ({ default: () => null }));
vi.mock("../client/src/components/BoardBroadcastPlayer", () => ({ BoardBroadcastPlayer: () => null }));

const player = (id: string, username: string, platform: Player["platform"], points: number): Player => ({
  id, username, platform, name: id, elo: 1600, country: "US", points,
  wins: points, draws: 0, losses: 0, buchholz: 0, colorHistory: [],
});
const players = [player("qa-p1", "samehandle", "chesscom", 4), player("qa-p2", "unique", "chesscom", 2), player("qa-p3", "samehandle", "lichess", 1), player("qa-p4", "opponent", "chesscom", 0)];
let state: DirectorState;

beforeEach(() => {
  localStorage.clear(); sessionStorage.clear(); runtime.navigate.mockReset();
  runtime.search = "?username=samehandle&playerId=qa-p3&platform=lichess";
  state = {
    tournamentId: "identity-event", tournamentName: "Identity event", format: "swiss", status: "in_progress", currentRound: 1, totalRounds: 5, roundMinutes: 25, players,
    rounds: [{ number: 1, status: "in_progress", games: [
      { id: "game1", round: 1, board: 1, whiteId: "qa-p1", blackId: "qa-p2", result: "*" },
      { id: "game2", round: 1, board: 2, whiteId: "qa-p4", blackId: "qa-p3", result: "*" },
    ] }],
  } as DirectorState;
  vi.stubGlobal("EventSource", class { close() {} addEventListener() {} });
  vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(
    url.endsWith("/live-state") ? state : url.endsWith("/broadcast") ? { broadcastEnabled: false } : {},
  ), { status: 200, headers: { "Content-Type": "application/json" } })));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("participant identity through the actual player page", () => {
  it("renders board 2 Black for the explicit Lichess participant and retains ID on the clock link", async () => {
    render(<PlayerView />);
    expect(await screen.findByText("Playing as Black")).toBeTruthy();
    expect(screen.queryByText("Playing as White")).toBeNull();
    expect(screen.getAllByText("(you)")).toHaveLength(1);
    const clock = document.querySelector<HTMLAnchorElement>('a[href*="/clock?"]')!;
    const params = new URL(clock.href).searchParams;
    expect(params.get("playerId")).toBe("qa-p3");
    expect(params.get("platform")).toBe("lichess");
    expect(params.get("myColor")).toBe("black");
  });

  it.each([
    "?username=samehandle",
    "?username=unique&playerId=missing",
    "?username=samehandle&playerId=missing&platform=lichess",
  ])("fails closed for an unresolved identity: %s", async search => {
    runtime.search = search; render(<PlayerView />);
    expect(await screen.findByRole("heading", { name: "Participant not identified" })).toBeTruthy();
    expect(screen.queryByText(/Playing as/)).toBeNull();
    expect(document.querySelector('a[href*="/clock?"]')).toBeNull();
  });

  it.each(["?username=UNIQUE", "?username=samehandle&platform=lichess"])("retains uniquely resolvable legacy URLs: %s", async search => {
    runtime.search = search; render(<PlayerView />);
    expect(await screen.findByText("Playing as Black")).toBeTruthy();
    expect(screen.getAllByText("(you)")).toHaveLength(1);
  });

  it("uses the explicit participant, not the first same-handle player, in completion", async () => {
    state.status = "completed";
    render(<PlayerView />);
    expect(await screen.findByText(/You finished #3/)).toBeTruthy();
    expect(screen.queryByText(/You finished #1/)).toBeNull();
    expect(screen.getAllByText("(you)")).toHaveLength(1);
  });

  it("round-trips ID and provider through rejoin and clock return query serialization", () => {
    const original = { username: "same+handle", playerId: "qa/p3", platform: "lichess" };
    const path = participantPlayPath("identity-event", original);
    expect(participantIdentityFromParams(new URL(path, "https://chessotb.club").searchParams)).toEqual(original);
  });
});
