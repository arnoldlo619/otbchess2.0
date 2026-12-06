import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createManualJoinProfile,
  createManualJoinUsername,
  formatJoinDate,
  getRegistrationIssuePresentation,
  isRateLimitError,
  parseManualRating,
  postPlayerToServer,
  type RegistrationIssue,
} from "../pages/Join";
import type { Player } from "../lib/tournamentData";

const player = {
  id: "player-alice-1",
  name: "Alice",
  username: "alice",
  elo: 1800,
  points: 0,
  wins: 0,
  draws: 0,
  losses: 0,
  buchholz: 0,
  colorHistory: [],
  platform: "chesscom",
} as Player;

function createMemoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() { return values.size; },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => Array.from(values.keys())[index] ?? null,
    removeItem: (key) => values.delete(key),
    setItem: (key, value) => values.set(key, value),
  } as Storage;
}

describe("Join registration issue presentation", () => {
  it.each([
    ["full", "Tournament Full"],
    ["duplicate", "Already Registered"],
    ["closed", "Registration Closed"],
    ["invalid", "Tournament Not Found"],
    ["network", "Could Not Register"],
    ["rate_limited", "Too Many Attempts"],
  ] as Array<[RegistrationIssue, string]>) ("presents %s failures distinctly", (issue, title) => {
    const presentation = getRegistrationIssuePresentation(issue);
    expect(presentation.title).toBe(title);
    expect(presentation.message.length).toBeGreaterThan(20);
  });
});

describe("Join manual rating fallback", () => {
  it("accepts only plausible whole-number chess ratings", () => {
    expect(parseManualRating("1650")).toBe(1650);
    expect(parseManualRating("99")).toBeNull();
    expect(parseManualRating("3501")).toBeNull();
    expect(parseManualRating("1650.5")).toBeNull();
    expect(parseManualRating("")).toBeNull();
  });

  it("creates a platform-preserving manual profile without verification claims", () => {
    expect(createManualJoinProfile("  alice  ", "Alice", 1700, "lichess")).toMatchObject({
      username: "alice",
      name: "Alice",
      rapid: 1700,
      blitz: 1700,
      bullet: 1700,
      classical: 1700,
      elo: 1700,
      platform: "lichess",
      manualRating: true,
    });
  });

  it("creates a readable unique roster handle for a player without a platform username", () => {
    expect(createManualJoinUsername("  Ada Lovelace!  ", "invite-1")).toBe("manual-ada-lovelace-invite-1");
    expect(createManualJoinUsername("", "invite-2")).toBe("manual-player-invite-2");
  });

  it("recognizes provider and HTTP rate-limit wording", () => {
    expect(isRateLimitError("429 Too Many Requests")).toBe(true);
    expect(isRateLimitError("Provider rate limit reached")).toBe(true);
    expect(isRateLimitError("Username not found")).toBe(false);
  });
});

describe("Join tournament context", () => {
  it("formats local calendar dates without timezone drift and handles missing values", () => {
    expect(formatJoinDate("2026-08-22")).toBe("Aug 22, 2026");
    expect(formatJoinDate()).toBe("Date to be announced");
    expect(formatJoinDate("not-a-date")).toBe("Date to be announced");
  });
});

describe("postPlayerToServer", () => {
  beforeEach(() => {
    vi.stubGlobal("localStorage", createMemoryStorage());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns success only after the server confirms the roster write", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ ok: true, player, registrationStatus: "registered", alreadyRegistered: false }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(postPlayerToServer("open-event", player)).resolves.toEqual({ success: true, acknowledgment: { player, registrationStatus: "registered", alreadyRegistered: false } });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/tournament/open-event/players",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("maps authoritative closed and invalid responses to recovery states", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: "registration_closed" }), {
        status: 409,
        headers: { "Content-Type": "application/json" },
      }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: "not_found" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(postPlayerToServer("closed-event", player)).resolves.toEqual({ success: false, reason: "closed" });
    await expect(postPlayerToServer("missing-event", player)).resolves.toEqual({ success: false, reason: "invalid" });
  });

  it("keeps network failures retryable instead of reporting false success", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    await expect(postPlayerToServer("open-event", player)).resolves.toEqual({ success: false, reason: "network" });
  });

  it("preserves an authoritative Retry-After duration for friendly wait guidance", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: "rate_limited" }), {
      status: 429,
      headers: { "Content-Type": "application/json", "Retry-After": "17" },
    })));
    await expect(postPlayerToServer("busy-event", player)).resolves.toEqual({
      success: false,
      reason: "rate_limited",
      retryAfterSeconds: 17,
    });
    expect(getRegistrationIssuePresentation("rate_limited", 17).message).toContain("17 seconds");
  });
});

describe("Join reliability integration", () => {
  const projectRoot = resolve(import.meta.dirname, "../../..");
  const joinSource = readFileSync(resolve(projectRoot, "client/src/pages/Join.tsx"), "utf8");
  const flowSource = readFileSync(resolve(projectRoot, "client/src/lib/joinRegistrationFlow.ts"), "utf8");
  const directorStateSource = readFileSync(resolve(projectRoot, "client/src/lib/directorState.ts"), "utf8");
  const serverSource = readFileSync(resolve(projectRoot, "server/index.ts"), "utf8");
  const directorSource = readFileSync(resolve(projectRoot, "client/src/pages/Director.tsx"), "utf8");

  it("uses one resolver and one registration action without QR/manual branches", () => {
    expect(joinSource).toContain("parseTournamentInvite(requestedCode)");
    expect(joinSource).toContain("parseTournamentInvite(input)");
    expect(joinSource).not.toContain("isQrMode");
    expect(joinSource.match(/await postPlayerToServer\(/g)).toHaveLength(1);
    expect(joinSource).not.toContain("triggerForJoin");
  });

  it("saves the original intent before the POST and updates caches only after acknowledgment", () => {
    const persist = joinSource.indexOf("saveRegistrationAttempt(current); // persist original intent BEFORE POST");
    const post = joinSource.indexOf("await postPlayerToServer(");
    const cache = joinSource.indexOf("addPlayerToTournament(event.config.id, acknowledgment.player)");
    expect(persist).toBeGreaterThan(0);
    expect(persist).toBeLessThan(post);
    expect(cache).toBeGreaterThan(post);
    expect(joinSource).toContain("if (!current.player)");
    expect(joinSource).toContain("Pending replays MUST reach the server");
  });

  it("retains active-director SSE missed-event recovery", () => {
    const playerRouteStart = serverSource.indexOf('app.get("/api/tournament/:id/players"');
    const playerRouteEnd = serverSource.indexOf('app.post("/api/tournament/:id/players"');
    const playerRoute = serverSource.slice(playerRouteStart, playerRouteEnd);
    const directorSyncStart = directorSource.indexOf("Server player sync — SSE stream");
    const directorSyncEnd = directorSource.indexOf("Auto-scroll to the Generate CTA", directorSyncStart);
    const directorSync = directorSource.slice(directorSyncStart, directorSyncEnd);
    expect(playerRoute).toContain('res.setHeader("Cache-Control", "no-store")');
    expect(directorSync).toContain('cache: "no-store"');
    expect(directorSync).toContain("es.onopen = () => { void refreshRemoteRoster(); };");
    expect(directorSync).toContain('document.addEventListener("visibilitychange", refreshOnVisibilityChange)');
    expect(directorSync).toContain("const rosterPoll = window.setInterval");
    expect(directorSync).toContain("window.clearInterval(rosterPoll)");
    expect(directorStateSource).toContain('reason: "duplicate"');
  });

  it("keeps distinct actionable outcomes, including capacity races and retry-after", () => {
    expect(flowSource).toContain('payload.error === "registration_full"');
    expect(flowSource).toContain('payload.error === "registration_closed"');
    expect(flowSource).toContain('response.status === 429');
    expect(flowSource).toContain('response.headers.get("Retry-After")');
    expect(joinSource).toContain('role="alert"');
    expect(joinSource).toContain("View pairings and results");
  });

  it("keeps keyboard, safe area and progressive camera access without a fixed overlay CTA", () => {
    expect(joinSource).toContain("useKeyboardScroll(contentRef, 24)");
    expect(joinSource).toContain("window.visualViewport");
    expect(joinSource).toContain("viewport.addEventListener(\"resize\", resize)");
    expect(joinSource).toContain("env(safe-area-inset-bottom)");
    expect(joinSource).not.toContain('className="mobile-action-bar"');
    expect(joinSource).toContain("const [showQrScanner, setShowQrScanner] = useState(false)");
    expect(joinSource).toContain("Camera access is requested only after you tap Scan QR code.");
    expect(joinSource).toContain("{showQrScanner &&");
  });

  it("keeps actual saved confirmation visible with correction and separate-person actions", () => {
    expect(joinSource).toContain('aria-label="Registration confirmation"');
    expect(joinSource).toContain('ack.registrationStatus === "checked_in" ? "Checked in" : "Registered"');
    expect(joinSource).toContain('setStep("success"); // keep confirmation visible');
    expect(joinSource).toContain("Register another person");
    expect(joinSource).toContain("Edit profile");
    expect(joinSource).toContain("Change tournament");
    expect(joinSource).toContain("not federation verification");
  });
});
