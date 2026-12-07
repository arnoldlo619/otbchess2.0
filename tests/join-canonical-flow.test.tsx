// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { getTournamentRegistrationPolicy } from "../shared/tournamentRegistration";
import { getRegistration, getRegistrationAttempt } from "../client/src/lib/registrationStore";
import { getTournamentConfig, registerTournament } from "../client/src/lib/tournamentRegistry";
import JoinPage from "../client/src/pages/Join";

const runtime = vi.hoisted(() => ({ urlCode: undefined as string | undefined, search: "", theme: "light", navigate: vi.fn(), localRoster: vi.fn() }));
vi.mock("wouter", () => ({
  useParams: () => ({ code: runtime.urlCode }),
  useSearch: () => runtime.search,
  useLocation: () => ["/join", runtime.navigate],
  Link: ({ href, children, ...props }: React.ComponentProps<"a">) => <a href={href} {...props}>{children}</a>,
}));
vi.mock("../client/src/contexts/ThemeContext", () => ({ useTheme: () => ({ theme: runtime.theme }) }));
vi.mock("../client/src/components/ThemeToggle", () => ({ ThemeToggle: () => <button type="button">Theme</button> }));
vi.mock("../client/src/components/QrScanner", () => ({ QrScanner: ({ onScan, onClose }: { onScan: (value: string) => void; onClose: () => void }) => <div role="dialog"><button onClick={() => onScan("AB-CD_E7")}>Simulate QR payload</button><button onClick={onClose}>Enter code manually</button></div> }));
vi.mock("../client/src/lib/directorState", () => ({ addPlayerToTournament: runtime.localRoster }));

type System = "chess.com" | "lichess" | "fide" | "unrated";
let system: System;
let status: string;
let count: number;
let nextAction: string;
let savedStatus: "registered" | "checked_in";
let failure: "lost_ack" | "closed" | "full" | null;
let lookupResult: "success" | "error" | "not_found";
let lookupName: string;
let posts: Array<{ player: { id: string; username: string; name: string; elo: number; ratingSource?: string }; registrationKey: string }>;
let fetchMock: ReturnType<typeof vi.fn>;
function json(data: unknown, code = 200) { return new Response(JSON.stringify(data), { status: code, headers: { "Content-Type": "application/json" } }); }
function resolution() { return { tournamentId: "canonical-event", inviteCode: "AB-CD_E7", name: "Private preview event", venue: "Preview room", date: "2026-12-10", format: "swiss_elim", rounds: 5, maxPlayers: 16, timeBase: 3, timeIncrement: 2, timePreset: "3+2", ratingSystem: system, ratingType: "blitz", status, playerCount: count, registrationPolicy: getTournamentRegistrationPolicy({ ratingSystem: system, ratingType: "blitz" }) }; }

beforeEach(() => {
  localStorage.clear(); sessionStorage.clear();
  runtime.urlCode = "AB-CD_E7"; runtime.search = ""; runtime.theme = "light"; runtime.navigate.mockReset(); runtime.localRoster.mockReset();
  system = "chess.com"; status = "registration"; count = 3; nextAction = "waiting_for_pairings"; savedStatus = "registered"; failure = null; lookupResult = "success";
  lookupName = `preview${Math.random().toString(36).slice(2)}`;
  posts = [];
  fetchMock = vi.fn(async (url: string, options?: RequestInit) => {
    if (url.startsWith("/api/auth/join/resolve/")) { return json(resolution()); }
    if (url === "/api/tournament/canonical-event/players" && options?.method === "POST") {
      const data = JSON.parse(options.body as string);
      // The request must already be durable before the first byte is sent.
      expect(getRegistrationAttempt("canonical-event")?.player).toEqual(data.player);
      expect(getRegistrationAttempt("canonical-event")?.registrationKey).toBe(data.registrationKey);
      posts.push(data);
      if (failure === "lost_ack") throw new TypeError("connection lost after commit");
      if (failure === "full") return json({ error: "registration_full" }, 409);
      if (failure === "closed") return json({ error: "registration_closed" }, 409);
      return json({ ok: true, player: { ...data.player, username: data.player.username.startsWith("manual-") ? `manual-server-${data.registrationKey}` : data.player.username.toLowerCase(), registrationStatus: savedStatus, checkedIn: savedStatus === "checked_in" }, registrationStatus: savedStatus, alreadyRegistered: posts.length > 1, count: 4, nextAction });
    }
    if (url.includes("/analysis")) return json({});
    if (url.startsWith("/api/chess/player/")) {
      if (lookupResult !== "success") return json({}, lookupResult === "not_found" ? 404 : 503);
      return json({ profile: { username: lookupName, name: "Online profile name" }, stats: { chess_rapid: { last: { rating: 1800 } }, chess_blitz: { last: { rating: 1650 } } } });
    }
    if (url.startsWith("/api/lichess/player/")) return json({ username: lookupName, perfs: { rapid: { rating: 1700 }, blitz: { rating: 1550 } } });
    throw new Error(`Unexpected request: ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function chooseManual(name = "Alex Same") {
  await screen.findByRole("heading", { name: "Your chess profile" });
  fireEvent.change(screen.getByLabelText("Player Name"), { target: { value: name } });
  fireEvent.click(screen.getByRole("button", { name: /I don’t have a|Enter my rating manually/ }));
  fireEvent.change(screen.getByLabelText("Your ELO rating"), { target: { value: "1650" } });
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  await screen.findByRole("heading", { name: "Review your registration" });
}
async function confirm() {
  fireEvent.click(screen.getByRole("button", { name: "Confirm registration" }));
  await screen.findByRole("heading", { name: "Registered" });
}

describe("one canonical event and form for every invite entry", () => {
  it.each(["direct", "typed", "pasted code", "pasted URL", "QR"])("resolves %s with complete code, clock, rating policy, and same review", async entry => {
    runtime.urlCode = entry === "direct" ? "AB-CD_E7" : undefined;
    render(<JoinPage />);
    if (entry === "QR") {
      fireEvent.click(screen.getByRole("button", { name: "Scan QR code" }));
      fireEvent.click(screen.getByRole("button", { name: "Simulate QR payload" }));
    } else if (entry !== "direct") {
      const input = screen.getByLabelText("Tournament Code");
      if (entry.startsWith("pasted")) fireEvent.paste(input, { clipboardData: { getData: () => entry === "pasted URL" ? "  https://chessotb.club/join/AB-CD_E7?t=ignored  " : "  AB-CD_E7  " } });
      else fireEvent.change(input, { target: { value: "AB-CD_E7" } });
      fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    }
    await screen.findByRole("heading", { name: "Private preview event" });
    expect(fetchMock.mock.calls[0][0]).toBe("/api/auth/join/resolve/AB-CD_E7");
    expect(screen.getByText("3+2")).toBeTruthy();
    expect(screen.getByText(/Chess.com blitz ratings/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /I don’t have a Chess.com username/ })).toBeTruthy();
    expect(screen.queryByText(/Lichess profile/)).toBeNull();
    await chooseManual();
    expect(posts).toHaveLength(0);
    await confirm();
    expect(posts).toHaveLength(1);
    expect(posts[0].player.name).toBe("Alex Same");
    expect(runtime.navigate).not.toHaveBeenCalled();
    expect(runtime.localRoster).toHaveBeenCalledWith("canonical-event", expect.objectContaining({ username: `manual-server-${posts[0].registrationKey}` }));
  });

  it("ignores stale cached host settings and distinguishes unknown invite from network failure", async () => {
    registerTournament({ ...resolution(), id: "wrong-cache", inviteCode: "AB-CD_E7", name: "Stale cache", directorCode: "", description: "", format: "swiss", date: "", venue: "", maxPlayers: 999, ratingSystem: "unrated", createdAt: "" });
    fetchMock.mockResolvedValueOnce(json({ error: "not_found" }, 404));
    render(<JoinPage />);
    await screen.findByRole("heading", { name: "Tournament Not Found" });
    expect(screen.queryByLabelText("Player Name")).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain("complete invite code");
    fetchMock.mockRejectedValueOnce(new TypeError("offline"));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByRole("heading", { name: "Could not load tournament" });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByRole("heading", { name: "Private preview event" });
    expect(screen.queryByText("Stale cache")).toBeNull();
  });


  it("preserves host director access when caching canonical participant settings", async () => {
    registerTournament({ ...resolution(), id: "canonical-event", directorCode: "DIR-private-preserved", description: "", format: "swiss", ratingSystem: "chess.com", createdAt: "" });
    render(<JoinPage />);
    await screen.findByLabelText("Player Name");
    expect(getTournamentConfig("canonical-event")?.directorCode).toBe("DIR-private-preserved");
    expect(getTournamentConfig("canonical-event")?.timePreset).toBe("3+2");
  });

  it("re-resolves when the route parameter changes without a component remount", async () => {
    const page = render(<JoinPage />);
    await screen.findByLabelText("Player Name");
    runtime.urlCode = "Other-Code_8";
    page.rerender(<JoinPage />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/api/auth/join/resolve/Other-Code_8", expect.anything()));
  });

  it("preserves demo OTB2026 without a real resolver or roster write", async () => {
    runtime.urlCode = "otb2026";
    render(<JoinPage />);
    await chooseManual("Demo player");
    await confirm();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByText("Demo registration saved on this device only.")).toBeTruthy();
  });
});

describe("atomic request identity and durable saved confirmation", () => {
  it("carries the canonical acknowledgment ID, not the submitted ID, to the board", async () => {
    const base = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string, options?: RequestInit) => {
      const response = await base(url, options);
      if (options?.method !== "POST") return response;
      const data = await response.json();
      return json({ ...data, player: { ...data.player, id: "canonical-player", platform: "lichess" } });
    });
    render(<JoinPage />); await chooseManual(); await confirm();
    fireEvent.click(screen.getByRole("button", { name: "Waiting for pairings" }));
    const target = new URL(runtime.navigate.mock.calls.at(-1)![0], "https://chessotb.club");
    expect(target.pathname).toBe("/tournament/canonical-event/play");
    expect(target.searchParams.get("playerId")).toBe("canonical-player");
    expect(target.searchParams.get("playerId")).not.toBe(posts[0].player.id);
    expect(target.searchParams.get("platform")).toBe("lichess");
    expect(target.searchParams.get("username")).toBe(`manual-server-${posts[0].registrationKey}`);
    expect(getRegistration("canonical-event")).toMatchObject({ playerId: "canonical-player", platform: "lichess" });
  });

  it("preserves explicit player ID and provider through legacy Join rejoin shortcuts", async () => {
    runtime.search = "?u=samehandle&playerId=qa-p3&platform=lichess";
    render(<JoinPage />);
    await waitFor(() => expect(runtime.navigate).toHaveBeenCalledWith("/tournament/canonical-event/play?username=samehandle&playerId=qa-p3&platform=lichess"));
    expect(posts).toHaveLength(0);
  });

  it("uses the keyboard visual viewport and retains a reachable in-flow primary action", async () => {
    const listeners = new Map<string, () => void>();
    const viewport = { height: 487, addEventListener: (name: string, callback: () => void) => listeners.set(name, callback), removeEventListener: vi.fn() };
    Object.defineProperty(window, "visualViewport", { value: viewport, configurable: true });
    const page = render(<JoinPage />);
    await screen.findByLabelText("Player Name");
    expect((page.container.firstElementChild as HTMLElement).style.height).toBe("487px");
    act(() => { viewport.height = 260; listeners.get("resize")?.(); });
    expect((page.container.firstElementChild as HTMLElement).style.height).toBe("260px");
    expect(screen.getByRole("button", { name: "Continue" }).closest("form")).toBeTruthy();
    expect(screen.getByRole("main").className).toContain("overflow-y-auto");
    Object.defineProperty(window, "visualViewport", { value: undefined, configurable: true });
  });

  it("sends no request when durable identity cannot be saved", async () => {
    render(<JoinPage />); await chooseManual();
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("storage denied"); });
    fireEvent.click(screen.getByRole("button", { name: "Confirm registration" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("could not be saved safely"));
    expect(posts).toHaveLength(0);
    setItem.mockRestore();
  });

  it("guards double taps and does not mutate the local roster before acknowledgment", async () => {
    let finish!: (response: Response) => void;
    const base = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string, options?: RequestInit) => {
      if (options?.method === "POST") { await base(url, options); return new Promise<Response>(resolve => { finish = resolve; }); }
      return base(url, options);
    });
    render(<JoinPage />); await chooseManual();
    const button = screen.getByRole("button", { name: "Confirm registration" });
    fireEvent.click(button); fireEvent.click(button);
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(runtime.localRoster).not.toHaveBeenCalled();
    finish(json({ ok: true, player: posts[0].player, registrationStatus: "registered", alreadyRegistered: false }));
    await screen.findByRole("heading", { name: "Registered" });
    expect(runtime.localRoster).toHaveBeenCalledTimes(1);
  });

  it("replays the exact pending payload after refresh even when event becomes closed and full", async () => {
    failure = "lost_ack";
    const first = render(<JoinPage />); await chooseManual();
    fireEvent.click(screen.getByRole("button", { name: "Confirm registration" }));
    await screen.findByRole("button", { name: "Retry registration" });
    const original = posts[0];
    expect(runtime.localRoster).not.toHaveBeenCalled();
    first.unmount(); status = "in_progress"; count = 16; failure = null; savedStatus = "checked_in"; nextAction = "view_my_board";
    render(<JoinPage />);
    const retry = await screen.findByRole("button", { name: "Retry registration" });
    expect(retry.hasAttribute("disabled")).toBe(false);
    fireEvent.click(retry);
    await screen.findByRole("heading", { name: "Checked in" });
    expect(posts[1]).toEqual(original);
    expect(screen.getByRole("button", { name: "View my board" })).toBeTruthy();
    expect(getRegistrationAttempt("canonical-event")?.acknowledgment?.registrationStatus).toBe("checked_in");
    fireEvent.click(screen.getByRole("button", { name: "View my board" }));
    expect(runtime.navigate).toHaveBeenCalledWith(expect.stringContaining(`manual-server-${original.registrationKey}`));
  });

  it("keeps saved Registered confirmation on refresh and explicitly rotates same-name identity", async () => {
    runtime.urlCode = undefined;
    const first = render(<JoinPage />);
    fireEvent.change(screen.getByLabelText("Tournament Code"), { target: { value: "AB-CD_E7" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await chooseManual(); await confirm();
    const original = posts[0];
    first.unmount();
    render(<JoinPage />);
    await screen.findByRole("heading", { name: "Registered" });
    await waitFor(() => expect(screen.getByRole("button", { name: "Register another person" }).hasAttribute("disabled")).toBe(false));
    expect(posts).toHaveLength(2); // same immutable request refreshes the saved receipt
    expect(posts[1]).toEqual(original);
    fireEvent.click(screen.getByRole("button", { name: "Register another person" }));
    await chooseManual(); await confirm();
    expect(posts).toHaveLength(3);
    expect(posts[2].player.name).toBe(original.player.name);
    expect(posts[2].registrationKey).not.toBe(original.registrationKey);
    expect(posts[2].player.id).not.toBe(original.player.id);
    expect(posts[2].player.username).not.toBe(original.player.username);
  });


  it("refreshes an acknowledged receipt to current Checked in and board state after reload", async () => {
    const first = render(<JoinPage />); await chooseManual(); await confirm();
    const original = posts[0];
    first.unmount(); status = "in_progress"; count = 16; savedStatus = "checked_in"; nextAction = "view_my_board";
    render(<JoinPage />);
    await screen.findByRole("heading", { name: "Checked in" });
    expect(posts).toHaveLength(2);
    expect(posts[1]).toEqual(original);
    expect(screen.getByRole("button", { name: "View my board" })).toBeTruthy();
    expect(runtime.localRoster).toHaveBeenCalledTimes(1); // receipt refresh is not a new local registration
  });

  it("labels a saved confirmation as stale if receipt refresh is offline", async () => {
    const first = render(<JoinPage />); await chooseManual(); await confirm();
    first.unmount(); failure = "lost_ack";
    render(<JoinPage />);
    await screen.findByRole("heading", { name: "Registered" });
    await screen.findByRole("button", { name: "Refresh confirmation" });
    expect(screen.getByRole("status").textContent).toContain("last confirmed registration");
    expect(posts[1]).toEqual(posts[0]);
  });

  it.each(["closed", "full"] as const)("blocks new registration when canonical resolver is %s", async state => {
    status = state === "closed" ? "completed" : "registration"; count = state === "full" ? 16 : 3;
    render(<JoinPage />);
    await screen.findByRole("heading", { name: state === "closed" ? "Registration Closed" : "Tournament Full" });
    expect(screen.getByRole("button", { name: "Continue" }).hasAttribute("disabled")).toBe(true);
    expect(posts).toHaveLength(0);
    expect(screen.getByRole("link", { name: "View pairings and results" }).getAttribute("href")).toBe("/tournament/canonical-event");
  });

  it("maps a last-seat server rejection to full without a false success or local roster mutation", async () => {
    failure = "full"; render(<JoinPage />); await chooseManual();
    fireEvent.click(screen.getByRole("button", { name: "Confirm registration" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Tournament Full"));
    expect(screen.queryByRole("heading", { name: "Registered" })).toBeNull();
    expect(runtime.localRoster).not.toHaveBeenCalled();
  });
});

describe("event-specific eligible profiles", () => {

  it("does not silently use a default 1200 for a rated account with no usable rating", async () => {
    const base = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation((url: string, options?: RequestInit) => url.startsWith("/api/chess/player/")
      ? Promise.resolve(json({ profile: { username: lookupName }, stats: {} })) : base(url, options));
    render(<JoinPage />); await screen.findByLabelText("Player Name");
    fireEvent.change(screen.getByLabelText("Player Name"), { target: { value: "Rated player" } });
    fireEvent.change(screen.getByLabelText("Chess.com username"), { target: { value: lookupName } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("no usable pairing rating"));
    expect(screen.queryByRole("heading", { name: "Review your registration" })).toBeNull();
    expect(posts).toHaveLength(0);
  });

  it.each(["not_found", "error"] as const)("distinguishes provider %s and preserves name and username for retry", async result => {
    lookupResult = result;
    render(<JoinPage />); await screen.findByLabelText("Player Name");
    fireEvent.change(screen.getByLabelText("Player Name"), { target: { value: "Keep my name" } });
    fireEvent.change(screen.getByLabelText("Chess.com username"), { target: { value: lookupName } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await screen.findByRole("button", { name: "Retry lookup" });
    expect(screen.getByRole("alert").textContent).toContain(result === "error" ? "temporarily unavailable" : "Account not found");
    expect((screen.getByLabelText("Player Name") as HTMLInputElement).value).toBe("Keep my name");
    expect((screen.getByLabelText("Chess.com username") as HTMLInputElement).value).toBe(lookupName);
    lookupResult = "success";
    fireEvent.click(screen.getByRole("button", { name: "Retry lookup" }));
    await screen.findByRole("heading", { name: "Review your registration" });
    await confirm();
    expect(posts[0].player.name).toBe("Keep my name");
    expect(posts[0].player.elo).toBe(1650);
  });
  it.each(["lichess", "fide", "unrated"] as const)("uses the same %s policy on direct and manual entry", async ratingSystem => {
    system = ratingSystem; runtime.theme = "dark";
    render(<JoinPage />); await screen.findByLabelText("Player Name");
    fireEvent.change(screen.getByLabelText("Player Name"), { target: { value: "Policy player" } });
    if (system === "unrated") {
      expect(screen.queryByLabelText("Your ELO rating")).toBeNull();
      expect(screen.queryByLabelText("Chess.com username")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    } else if (system === "fide") {
      expect(screen.queryByLabelText("Chess.com username")).toBeNull();
      fireEvent.change(screen.getByLabelText("Your ELO rating"), { target: { value: "1900" } });
      fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    } else {
      expect(screen.queryByLabelText("Chess.com username")).toBeNull();
      fireEvent.change(screen.getByLabelText("Lichess username"), { target: { value: lookupName } });
      fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    }
    await screen.findByRole("heading", { name: "Review your registration" }); await confirm();
    expect(posts[0].player.elo).toBe(system === "unrated" ? 1200 : system === "fide" ? 1900 : 1550);
    if (system === "unrated") expect(posts[0].player.ratingSource).toBe("default");
    if (system === "fide") expect(posts[0].player.ratingSource).toBe("manual");
  });
});
