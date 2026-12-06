// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TournamentConfig } from "../client/src/lib/tournamentRegistry";

const mocks = vi.hoisted(() => ({
  theme: "light",
  user: { id: "123", isGuest: false, displayName: "Preview Host" } as { id: string; isGuest: boolean; displayName: string } | null,
  loading: false,
  navigate: vi.fn(),
  authFetch: vi.fn(),
  loginAsGuest: vi.fn(),
  confetti: vi.fn(),
  swipe: null as null | { onSwipeLeft: () => void },
}));
vi.mock("../client/src/contexts/ThemeContext", () => ({ useTheme: () => ({ theme: mocks.theme }) }));
vi.mock("../client/src/context/AuthContext", () => ({ useAuthContext: () => ({ user: mocks.user, loading: mocks.loading, loginAsGuest: mocks.loginAsGuest }) }));
vi.mock("wouter", () => ({ useLocation: () => ["/", mocks.navigate] }));
vi.mock("../client/src/lib/apiFetch", () => ({ authFetch: mocks.authFetch }));
vi.mock("../client/src/lib/clubsApi", () => ({ apiListMyClubs: async () => [] }));
vi.mock("../client/src/hooks/useConfetti", () => ({ useConfetti: () => ({ fireConfetti: mocks.confetti }) }));
vi.mock("../client/src/hooks/useKeyboardScroll", () => ({ useKeyboardScroll: vi.fn() }));
vi.mock("../client/src/hooks/useSwipeGesture", () => ({ useSwipeGesture: (_ref: unknown, callbacks: { onSwipeLeft: () => void }) => { mocks.swipe = callbacks; } }));
vi.mock("../client/src/hooks/useAccessibleOverlay", () => ({ useAccessibleOverlay: vi.fn() }));
vi.mock("../client/src/components/ImageCropDialog", () => ({ ImageCropDialog: () => null, readImageFile: vi.fn() }));
vi.mock("qrcode.react", () => ({ QRCodeSVG: ({ value, title }: { value: string; title: string }) => <svg role="img" aria-label={title} data-qr-payload={value} /> }));

import { TournamentWizard, tournamentWizardDraftKey } from "../client/src/components/TournamentWizard";
import { readDraft, writeDraft } from "../client/src/lib/draftStorage";
import { getTournamentConfig, listTournaments } from "../client/src/lib/tournamentRegistry";
import { loadTournamentState } from "../client/src/lib/directorState";

type Config = TournamentConfig & { entryMode?: string };
type Data = Config & { tournamentId?: string; creationConfig?: Config; creationStatus?: string; creationError?: string; entryMode?: string };
type Draft = { mode: string; entryMode?: string; step: number; data: Data };
const key = tournamentWizardDraftKey();
const draft = () => readDraft<Draft>(key)!;
const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const next = () => fireEvent.click(screen.getAllByRole("button", { name: "Continue", exact: true })[0]);
const create = () => fireEvent.click(screen.getAllByRole("button", { name: "Create tournament", exact: true })[0]);
const flush = async () => { await act(async () => { await Promise.resolve(); }); };
function result(config: Config, overrides: Partial<Config> = {}, stateOverrides: Record<string, unknown> = {}) {
  const canonical = { ...config, ...overrides, directorCode: "" };
  return { ok: true, json: async () => ({ ok: true, tournamentId: config.id, inviteCode: canonical.inviteCode, config: canonical, revision: 4,
    state: { tournamentId: config.id, tournamentName: canonical.name, totalRounds: canonical.rounds, format: canonical.format, players: [], rounds: [], currentRound: 0, status: "registration", roundMinutes: 25, ...stateOverrides } }) };
}
function payload() { return JSON.parse(String(mocks.authFetch.mock.calls.at(-1)?.[1].body)); }
async function select(mode = "Quickstart") {
  fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${mode}\\.`) }));
  await act(async () => { vi.advanceTimersByTime(220); });
}
async function fresh(mode = "Quickstart") {
  render(<TournamentWizard open onClose={vi.fn()} />);
  await select(mode);
}
function reopen() { cleanup(); render(<TournamentWizard open onClose={vi.fn()} />); }

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear(); sessionStorage.clear();
  mocks.theme = "light"; mocks.user = { id: "123", isGuest: false, displayName: "Preview Host" }; mocks.loading = false;
  mocks.authFetch.mockReset(); mocks.loginAsGuest.mockReset(); mocks.navigate.mockReset(); mocks.confetti.mockReset();
  mocks.loginAsGuest.mockResolvedValue({ id: "456", isGuest: true, displayName: "Guest" });
  mocks.authFetch.mockImplementation(async (_url: string, options: RequestInit) => result(JSON.parse(String(options.body)).config));
  vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false })));
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: vi.fn().mockResolvedValue(undefined) } });
});
afterEach(() => {
  cleanup(); vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});

describe("Quickstart setup and persisted entry choice", () => {
  it.each(["light", "dark"])("creates from the single setup screen with effective audited defaults in %s", async (theme) => {
    mocks.theme = theme;
    await fresh();
    expect(screen.getByText("Swiss · 5 rounds · 16 players")).toBeTruthy();
    expect(screen.getByText("10+5")).toBeTruthy();
    expect(screen.queryByText(/under 30 seconds/i)).toBeNull();
    expect(screen.queryByLabelText("Tournament date")).toBeNull();
    expect((screen.getAllByRole("button", { name: "Create tournament" })[0] as HTMLButtonElement).disabled).toBe(true);
    expect(mocks.authFetch).not.toHaveBeenCalled();
    change("Tournament name", "Private Quickstart QA");
    create(); await flush();
    expect(payload().config).toMatchObject({ entryMode: "quickstart", name: "Private Quickstart QA", format: "swiss", rounds: 5, maxPlayers: 16, timeBase: 10, timeIncrement: 5, timePreset: "10+5", ratingSystem: "chess.com", ratingType: "rapid" });
    expect(payload().tournamentId).toMatch(/^private-quickstart-qa-\d{4}-[A-Za-z0-9_-]{10}$/);
    expect(screen.getByTestId("tournament-invite-code").textContent).toBe(payload().inviteCode);
    const url = `${window.location.origin}/join/${payload().inviteCode}`;
    expect(screen.getByRole("img", { name: /Scan to join/ }).getAttribute("data-qr-payload")).toBe(url);
    fireEvent.click(screen.getByRole("button", { name: "Copy link" })); await flush();
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(url);
    const id = payload().tournamentId;
    const postCount = mocks.authFetch.mock.calls.length;
    fireEvent.click(screen.getAllByRole("button", { name: "Go to Tournament", exact: true })[0]); await flush();
    expect(mocks.navigate).toHaveBeenCalledWith(`/tournament/${id}/manage`);
    expect(mocks.authFetch).toHaveBeenCalledTimes(postCount);
  });

  it("edits existing clock, competition, location, club, description and rating controls without changing entry mode", async () => {
    await fresh(); change("Tournament name", "Custom Quickstart QA");
    fireEvent.click(screen.getByRole("button", { name: "Edit tournament format, rounds and capacity" }));
    change("Tournament Rounds", "7"); change("Maximum Players", "24");
    fireEvent.click(screen.getByRole("button", { name: "Clock", exact: true }));
    fireEvent.click(screen.getByRole("button", { name: /Custom\s*Set manually/ }));
    change("Custom Base", "17"); change("Custom Inc", "9");
    expect(screen.getByText("17+9")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Ratings", exact: true }));
    fireEvent.click(screen.getByRole("button", { name: /Lichess\s*Lichess rating source/ }));
    fireEvent.click(screen.getByRole("button", { name: /blitz\s*Faster online games/ }));
    fireEvent.click(screen.getByRole("button", { name: "Date & venue", exact: true }));
    change("Tournament date", "2026-12-20"); change("Tournament location", "Preview Chess Hall");
    change("Prizes, dress code, parking info…", "Private preview only");
    reopen();
    expect(screen.getByText("Swiss · 7 rounds · 24 players")).toBeTruthy();
    expect(screen.getByText("17+9")).toBeTruthy();
    expect(draft().data).toMatchObject({ date: "2026-12-20", venue: "Preview Chess Hall", ratingSystem: "lichess", ratingType: "blitz" });
    create(); await flush();
    expect(payload().config).toMatchObject({ entryMode: "quickstart", format: "swiss", rounds: 7, maxPlayers: 24, timeBase: 17, timeIncrement: 9, ratingSystem: "lichess", ratingType: "blitz", venue: "Preview Chess Hall", description: "Private preview only" });
  });

  it("clears only mode-specific Large Event fields on an explicit Quickstart switch", async () => {
    await fresh("Large Event"); change("Tournament name", "Shared Event Details");
    next(); change("Tournament date", "2026-12-21"); next(); change("Tournament location", "Retained venue"); next();
    change("Tournament Rounds", "5"); change("Planned qualifying cut", "8");
    const previous = draft(); previous.data.swissPhaseRounds = 5; previous.data.isBracketParent = true;
    cleanup(); writeDraft(key, previous); render(<TournamentWizard open onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Back to mode selection" })); await select();
    expect(draft()).toMatchObject({ mode: "quickstart", entryMode: "quickstart", data: { entryMode: "quickstart", name: "Shared Event Details", venue: "Retained venue", date: "2026-12-21", format: "swiss", rounds: 5, maxPlayers: 16, isBracketParent: false } });
    expect(draft().data.swissRounds).toBeUndefined(); expect(draft().data.swissPhaseRounds).toBeUndefined(); expect(draft().data.elimCutoff).toBeUndefined();
    create(); await flush();
    expect(payload().config).not.toHaveProperty("swissRounds"); expect(payload().config).not.toHaveProperty("swissPhaseRounds"); expect(payload().config).not.toHaveProperty("elimCutoff");
  });

  it("preserves same-mode custom drafts even when their format differs from their entry choice", async () => {
    await fresh(); change("Tournament name", "Custom format draft");
    fireEvent.click(screen.getByRole("button", { name: "Edit tournament format, rounds and capacity" }));
    change("Tournament Format", "swiss_elim"); change("Tournament Rounds", "7"); change("Maximum Players", "32"); change("Planned qualifying cut", "8");
    reopen(); expect(draft().mode).toBe("quickstart");
    expect(screen.getByText("Swiss + Elimination · 7 rounds · 32 players")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Back to mode selection" })); await select();
    expect(draft().data).toMatchObject({ entryMode: "quickstart", format: "swiss_elim", rounds: 7, maxPlayers: 32, elimCutoff: 8 });
  });

  it.each(["Large Event", "Quads"])("retains seven focused questions and selected controls for %s", async (mode) => {
    await fresh(mode); change("Tournament name", `${mode} Preview`); next(); next(); next();
    expect(screen.getByText("Step 4 of 8")).toBeTruthy();
    if (mode === "Large Event") {
      change("Tournament Rounds", "5"); change("Planned qualifying cut", "8");
      expect(screen.getByText("5 Swiss rounds → Top 8 advance → 3 knockout rounds")).toBeTruthy();
    } else {
      expect((screen.getByLabelText("Tournament Rounds") as HTMLSelectElement).disabled).toBe(true);
      expect((screen.getByLabelText("Tournament Rounds") as HTMLSelectElement).value).toBe("3");
    }
    next(); fireEvent.click(screen.getByRole("button", { name: /10\+5\s*Rapid/ })); next(); next(); create(); await flush();
    expect(payload().config.entryMode).toBe(mode === "Large Event" ? "large_event" : "quads");
    expect(payload().config).toMatchObject(mode === "Large Event" ? { format: "swiss_elim", rounds: 5, swissRounds: 5, swissPhaseRounds: 5, elimCutoff: 8, maxPlayers: 100 } : { format: "quads", rounds: 3, quadRatingSource: "rapid" });
  });

  it("migrates a legacy aliased Large Event draft, merges missing defaults and repairs the stale Swiss mirror", async () => {
    writeDraft(key, { mode: "quickstart", step: 3, data: { name: "Legacy Large", format: "swiss_elim", rounds: 5, swissRounds: 3, maxPlayers: 100, date: "2026-12-20", inviteCode: "AB-CD_E7", directorCode: "DIR-SAVED" } });
    render(<TournamentWizard open onClose={vi.fn()} />);
    await flush();
    expect(draft()).toMatchObject({ mode: "large_event", entryMode: "large_event", data: { name: "Legacy Large", rounds: 5, swissRounds: 5, timeBase: 10, timeIncrement: 5, inviteCode: "AB-CD_E7" } });
    expect((screen.getByLabelText("Tournament Rounds") as HTMLSelectElement).value).toBe("5");
  });

  it.each(["Large Event", "Quads"])("preserves edited %s settings when reopening and explicitly selecting the same mode", async (mode) => {
    await fresh(mode); change("Tournament name", "Same Mode Preview"); next(); next(); next();
    change("Maximum Players", mode === "Quads" ? "24" : "48");
    if (mode === "Large Event") { change("Tournament Rounds", "7"); change("Planned qualifying cut", "16"); }
    const reviewed = draft().data;
    await flush(); reopen();
    expect(draft().data).toEqual(reviewed);
    fireEvent.click(screen.getByRole("button", { name: "Back to mode selection" })); await select(mode);
    expect(draft().data).toEqual(reviewed);
  });

  it.each(["doubleswiss", "roundrobin", "elimination"])("retains Large Event entry identity while saving edited %s format without obsolete qualification fields", async (format) => {
    await fresh("Large Event"); change("Tournament name", "Edited Format Preview"); next(); next(); next();
    change("Tournament Rounds", "5"); change("Planned qualifying cut", "8"); change("Tournament Format", format);
    next(); fireEvent.click(screen.getByRole("button", { name: /10\+5\s*Rapid/ })); next(); next(); create(); await flush();
    expect(payload().config.entryMode).toBe("large_event");
    expect(payload().config.format).toBe(format);
    expect(payload().config.rounds).toBe(format === "roundrobin" ? 99 : format === "doubleswiss" ? 7 : 5);
    expect(payload().config).not.toHaveProperty("swissRounds"); expect(payload().config).not.toHaveProperty("swissPhaseRounds"); expect(payload().config).not.toHaveProperty("elimCutoff");
  });
});

describe("durable server-confirmed creation", () => {
  it("persists all identity fields before guest authentication and waits for its token before POST", async () => {
    mocks.user = null;
    let resolveGuest!: (value: unknown) => void;
    mocks.loginAsGuest.mockImplementation(() => {
      expect(draft().data).toMatchObject({ creationStatus: "syncing", tournamentId: expect.any(String), inviteCode: expect.any(String), directorCode: expect.any(String) });
      expect(draft().data.creationConfig?.id).toBe(draft().data.tournamentId);
      return new Promise((resolve) => { resolveGuest = resolve; });
    });
    await fresh(); change("Tournament name", "Guest Preview");
    fireEvent.keyDown(screen.getByLabelText("Tournament name"), { key: "Enter" });
    act(() => mocks.swipe?.onSwipeLeft());
    expect(mocks.loginAsGuest).not.toHaveBeenCalled();
    create();
    expect(mocks.loginAsGuest).toHaveBeenCalledWith("Guest Preview");
    expect(mocks.authFetch).not.toHaveBeenCalled();
    expect(screen.getByRole("status").textContent).toMatch(/Syncing/);
    expect(screen.queryByRole("img", { name: /Scan to join/ })).toBeNull();
    await act(async () => { resolveGuest({ id: "456", isGuest: true, displayName: "Guest Preview" }); });
    expect(mocks.authFetch).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("img", { name: /Scan to join/ })).toBeTruthy();
  });

  it("blocks duplicate create taps and adopts canonical config plus existing roster/history on recovery", async () => {
    let resolveRequest!: (value: unknown) => void;
    mocks.authFetch.mockImplementation(() => new Promise((resolve) => { resolveRequest = resolve; }));
    await fresh(); change("Tournament name", "Canonical Preview");
    const buttons = screen.getAllByRole("button", { name: "Create tournament", exact: true });
    fireEvent.click(buttons[0]); fireEvent.click(buttons[1]);
    expect(mocks.authFetch).toHaveBeenCalledTimes(1);
    const original = payload().config;
    await act(async () => { resolveRequest(result(original, { name: "Canonical name", timeBase: 15, timeIncrement: 10, inviteCode: "AB-CD_E7" }, { players: [{ id: "already-registered", name: "Participant", username: "participant", elo: 1500 }], currentRound: 2, status: "in_progress" })); });
    expect(screen.getByTestId("tournament-invite-code").textContent).toBe("AB-CD_E7");
    expect(screen.getByText("Canonical name")).toBeTruthy();
    expect(getTournamentConfig(original.id)).toMatchObject({ name: "Canonical name", timeBase: 15, timeIncrement: 10, inviteCode: "AB-CD_E7", directorCode: original.directorCode });
    expect(loadTournamentState(original.id)).toMatchObject({ currentRound: 2, status: "in_progress", players: [{ id: "already-registered" }] });
  });

  it("retries the identical frozen event and invite after a lost response and reload", async () => {
    mocks.authFetch.mockRejectedValueOnce(new TypeError("Connection interrupted"));
    await fresh(); change("Tournament name", "Lost Response Preview"); create(); await flush();
    const original = payload();
    expect(listTournaments()).toHaveLength(0);
    expect(screen.getByRole("alert").textContent).toContain("Connection interrupted");
    expect(screen.queryByRole("img", { name: /Scan to join/ })).toBeNull();
    reopen();
    expect(screen.getByRole("button", { name: "Retry", exact: true })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Retry", exact: true })); await flush();
    expect(payload()).toEqual(original);
    expect(listTournaments()).toHaveLength(1);
    expect(draft().data.creationStatus).toBe("ready");
    expect(screen.getByRole("img", { name: /Scan to join/ }).getAttribute("data-qr-payload")).toBe(`${window.location.origin}/join/${original.inviteCode}`);
  });

  it("restores an interrupted syncing draft as actionable Retry rather than indefinitely syncing or sharing", async () => {
    mocks.authFetch.mockImplementation(() => new Promise(() => undefined));
    await fresh(); change("Tournament name", "Interrupted Preview"); create();
    expect(draft().data.creationStatus).toBe("syncing");
    const original = payload(); reopen();
    expect(screen.getByRole("alert").textContent).toContain("Creation was interrupted");
    mocks.authFetch.mockImplementation(async (_url: string, options: RequestInit) => result(JSON.parse(String(options.body)).config));
    fireEvent.click(screen.getByRole("button", { name: "Retry", exact: true })); await flush();
    expect(payload()).toEqual(original);
    expect(draft().data.creationStatus).toBe("ready");
  });

  it("never shows ready QR or grants a local tournament for incomplete or failed server acknowledgements", async () => {
    mocks.authFetch.mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true }) });
    await fresh(); change("Tournament name", "No Fake Ready Preview"); create(); await flush();
    expect(screen.getByRole("alert").textContent).toContain("server has not confirmed");
    expect(screen.queryByRole("img", { name: /Scan to join/ })).toBeNull(); expect(listTournaments()).toHaveLength(0);
    mocks.authFetch.mockResolvedValueOnce({ ok: false, json: async () => ({ error: "Not authenticated" }) });
    fireEvent.click(screen.getByRole("button", { name: "Retry", exact: true })); await flush();
    expect(screen.getByRole("alert").textContent).toContain("Not authenticated");
    expect(listTournaments()).toHaveLength(0);
  });

  it("does not send a creation request when browser storage cannot persist its identity", async () => {
    await fresh(); change("Tournament name", "Storage Failure Preview");
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException("Quota exceeded", "QuotaExceededError"); });
    create(); await flush();
    expect(mocks.authFetch).not.toHaveBeenCalled(); expect(mocks.loginAsGuest).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("No tournament request was sent");
  });

  it("retains the original ID and codes when guest authentication fails then succeeds on retry", async () => {
    mocks.user = null; mocks.loginAsGuest.mockRejectedValueOnce(new Error("Guest sign-in unavailable"));
    await fresh(); change("Tournament name", "Auth Retry Preview"); create(); await flush();
    const original = draft().data.creationConfig;
    expect(mocks.authFetch).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("Guest sign-in unavailable");
    fireEvent.click(screen.getByRole("button", { name: "Retry", exact: true })); await flush();
    expect(payload().config).toEqual(original);
    expect(mocks.loginAsGuest).toHaveBeenCalledTimes(2);
  });

  it("restores confirmed sharing across reload without a second create and preserves exact mixed invite characters", async () => {
    mocks.authFetch.mockImplementation(async (_url: string, options: RequestInit) => result(JSON.parse(String(options.body)).config, { inviteCode: "AB-CD_E7" }));
    await fresh(); change("Tournament name", "Restored Success Preview"); create(); await flush();
    const first = draft().data;
    reopen(); await flush();
    expect(mocks.authFetch).toHaveBeenCalledTimes(1);
    expect(draft().data).toEqual(first);
    expect(screen.getByTestId("tournament-invite-code").textContent).toBe("AB-CD_E7");
    expect(screen.getByRole("img", { name: /Scan to join/ }).getAttribute("data-qr-payload")).toBe(`${window.location.origin}/join/AB-CD_E7`);
  });

  it("creates separate random-suffixed event identities for deliberate new events with the same name and date", async () => {
    await fresh(); change("Tournament name", "Repeated Club Night"); create(); await flush();
    const first = payload();
    fireEvent.click(screen.getAllByRole("button", { name: "Go to Tournament", exact: true })[0]); await flush();
    cleanup(); await fresh(); change("Tournament name", "Repeated Club Night"); create(); await flush();
    const second = payload();
    expect(first.tournamentId).not.toBe(second.tournamentId);
    expect(first.inviteCode).not.toBe(second.inviteCode);
    expect(listTournaments()).toHaveLength(2);
  });

  it("keeps frozen identity before POST and offers a retry after the explicit creation request times out", async () => {
    mocks.authFetch.mockImplementation((_url: string, options: RequestInit) => {
      expect(draft().data.creationConfig).toEqual(JSON.parse(String(options.body)).config);
      return new Promise((_resolve, reject) => options.signal?.addEventListener("abort", () => reject(new DOMException("Request aborted", "AbortError"))));
    });
    await fresh(); change("Tournament name", "Timeout Preview"); create();
    const first = payload();
    await act(async () => { vi.advanceTimersByTime(30000); });
    expect(screen.getByRole("alert").textContent).toContain("request took too long");
    expect(draft().data.creationConfig?.id).toBe(first.tournamentId);
    mocks.authFetch.mockImplementation(async (_url: string, options: RequestInit) => result(JSON.parse(String(options.body)).config));
    fireEvent.click(screen.getByRole("button", { name: "Retry", exact: true })); await flush();
    expect(payload()).toEqual(first);
  });
});
