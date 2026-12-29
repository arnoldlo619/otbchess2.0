// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TournamentConfig } from "../client/src/lib/tournamentRegistry";

const mocks = vi.hoisted(() => ({
  theme: "light",
  user: null as { id: string; isGuest: boolean; displayName: string } | null,
  navigate: vi.fn(),
  authFetch: vi.fn(),
  loginAsGuest: vi.fn(),
}));

vi.mock("../client/src/contexts/ThemeContext", () => ({ useTheme: () => ({ theme: mocks.theme }) }));
vi.mock("../client/src/context/AuthContext", () => ({ useAuthContext: () => ({ user: mocks.user, loading: false, loginAsGuest: mocks.loginAsGuest }) }));
vi.mock("wouter", () => ({ useLocation: () => ["/", mocks.navigate] }));
vi.mock("../client/src/lib/apiFetch", () => ({ authFetch: mocks.authFetch }));
vi.mock("../client/src/lib/clubsApi", () => ({ apiListMyClubs: async () => [] }));
vi.mock("../client/src/hooks/useConfetti", () => ({ useConfetti: () => ({ fireConfetti: vi.fn() }) }));
vi.mock("../client/src/hooks/useKeyboardScroll", () => ({ useKeyboardScroll: vi.fn() }));
vi.mock("../client/src/hooks/useSwipeGesture", () => ({ useSwipeGesture: vi.fn() }));
vi.mock("../client/src/hooks/useAccessibleOverlay", () => ({ useAccessibleOverlay: vi.fn() }));
vi.mock("../client/src/components/ImageCropDialog", () => ({ ImageCropDialog: () => null, readImageFile: vi.fn() }));

import { TournamentWizard, tournamentWizardDraftKey } from "../client/src/components/TournamentWizard";
import { readDraft, writeDraft } from "../client/src/lib/draftStorage";
import { getTournamentConfig, listTournaments } from "../client/src/lib/tournamentRegistry";
import { addPlayerToTournament, loadTournamentState } from "../client/src/lib/directorState";

type DraftFixture = {
  mode: string;
  quickstartFlowVersion?: 2;
  step: number;
  data: Record<string, unknown> & { rounds: number; swissRounds?: number; maxPlayers: number; format: string };
};

const draftKey = tournamentWizardDraftKey();
const draft = () => readDraft<DraftFixture>(draftKey)!;
const next = () => fireEvent.click(screen.getAllByRole("button", { name: "Continue" })[0]);
const back = () => fireEvent.click(screen.getAllByRole("button", { name: "Back", exact: true })[0]);
async function create() {
  await act(async () => {
    fireEvent.click(screen.getAllByRole("button", { name: "Create tournament", exact: true })[0]);
    await Promise.resolve();
  });
  expect(draft().data.creationStatus).toBe("ready");
  expect(screen.getByTestId("tournament-invite-code").textContent).toBe(listTournaments()[0].inviteCode);
}
const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

function canonicalResult(config: TournamentConfig) {
  const canonical = { ...config, directorCode: "" };
  return { ok: true, json: async () => ({
    ok: true,
    tournamentId: canonical.id,
    inviteCode: canonical.inviteCode,
    config: canonical,
    revision: 4,
    state: {
      tournamentId: canonical.id,
      tournamentName: canonical.name,
      totalRounds: canonical.rounds,
      format: canonical.format,
      config: canonical,
      players: [],
      rounds: [],
      currentRound: 0,
      status: "registration",
      roundMinutes: 25,
      timeBase: canonical.timeBase,
      timeIncrement: canonical.timeIncrement,
      maxPlayers: canonical.maxPlayers,
      ...(canonical.format === "swiss_elim" ? { swissRounds: canonical.swissRounds, elimCutoff: canonical.elimCutoff, elimPhase: "swiss" } : {}),
    },
  }) };
}

async function startSettings(mode = "Large Event") {
  render(<TournamentWizard open onClose={vi.fn()} />);
  fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${mode}\\.`) }));
  await act(async () => { vi.advanceTimersByTime(220); });
  change("Tournament name", "December Audit Open");
  if (mode === "Quickstart") {
    expect(screen.getByRole("region", { name: "Name & cover" })).toBeTruthy();
    expect(screen.getByRole("navigation", { name: "Tournament setup steps" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Create tournament" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit settings" })).toBeNull();
    next();
    expect(screen.getByLabelText("Tournament date")).toBeTruthy();
    change("Tournament location", "Audit Chess Hall");
    next();
    expect(screen.getByText("Swiss · 5 rounds · up to 16 players.")).toBeTruthy();
    expect(draft()).toMatchObject({ quickstartFlowVersion: 2, step: 2 });
    return;
  }
  next(); // date is prefilled by the selected format
  next();
  change("Tournament location", "Audit Chess Hall");
  next();
}

function finishReview(mode = "Large Event") {
  next();
  const clock = screen.getByRole("button", { name: /10\+5\s*Rapid/ });
  if (mode === "Quickstart") expect(clock.getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(clock);
  next();
  next();
  if (mode === "Quickstart") {
    expect(screen.getByRole("region", { name: "Review & create" })).toBeTruthy();
    expect(draft().step).toBe(5);
  }
  expect(mocks.authFetch).not.toHaveBeenCalled();
  expect(mocks.loginAsGuest).not.toHaveBeenCalled();
}

function selectedOption(label: string) {
  const select = screen.getByLabelText(label) as HTMLSelectElement;
  return within(select).getByRole("option", { selected: true });
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  sessionStorage.clear();
  mocks.theme = "light";
  mocks.user = null;
  mocks.authFetch.mockReset();
  mocks.authFetch.mockImplementation(async (_url: string, options: RequestInit) => canonicalResult(JSON.parse(String(options.body)).config));
  mocks.loginAsGuest.mockReset();
  mocks.loginAsGuest.mockResolvedValue({ id: "456", isGuest: true, displayName: "December Audit Open" });
  mocks.navigate.mockClear();
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false })));
  vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("December Large Event setup audit", () => {
  it.each(["light", "dark"])("reviews and saves the selected five Swiss rounds and top-eight cut in %s theme", async (theme) => {
    mocks.theme = theme;
    await startSettings();
    expect((screen.getByLabelText("Tournament Rounds") as HTMLSelectElement).value).toBe("3");
    change("Tournament Rounds", "5");
    change("Planned qualifying cut", "8");
    expect(screen.getByText("5 Swiss rounds → Top 8 advance → 3 knockout rounds")).toBeTruthy();
    expect(screen.getByText("8 projected total rounds, including knockout.")).toBeTruthy();
    expect(screen.getByText("Qualification only. Knockout rounds are additional.")).toBeTruthy();
    expect(draft().data.swissRounds).toBe(5);
    expect(draft().data.rounds).toBe(5);

    for (const label of ["Tournament Format", "Tournament Rounds", "Maximum Players", "Planned qualifying cut"]) {
      expect(selectedOption(label).getAttribute("aria-selected")).toBe("true");
      expect(screen.getByLabelText(label).parentElement?.querySelector("svg.lucide-check")).toBeTruthy();
    }

    finishReview();
    expect(screen.getByText("December Audit Open")).toBeTruthy();
    expect(screen.getByText("Audit Chess Hall")).toBeTruthy();
    expect(screen.getByText("5 Swiss rounds → Top 8 advance → 3 knockout rounds")).toBeTruthy();
    expect(screen.getByText(/The final cut depends on eligible attendance/)).toBeTruthy();
    await create();
    expect(mocks.loginAsGuest).toHaveBeenCalledTimes(1);
    expect(mocks.loginAsGuest).toHaveBeenCalledWith("December Audit Open");

    const saved = listTournaments()[0] as ReturnType<typeof listTournaments>[number] & { swissPhaseRounds?: number };
    expect(saved).toMatchObject({ entryMode: "large_event", name: "December Audit Open", venue: "Audit Chess Hall", format: "swiss_elim", rounds: 5, swissPhaseRounds: 5, swissRounds: 5, elimCutoff: 8, maxPlayers: 100 });
    expect(getTournamentConfig(saved.id)).toMatchObject({ rounds: 5, swissRounds: 5, elimCutoff: 8 });
    expect(screen.getByText("5 Swiss rounds → Top 8 advance → 3 knockout rounds")).toBeTruthy();

    // The existing local-first Join bootstrap must consume the same qualification count.
    expect(addPlayerToTournament(saved.id, { id: "audit-player", name: "Audit Player", username: "audit", elo: 1500 })).toEqual({ success: true, reason: "ok" });
    expect(loadTournamentState(saved.id)).toMatchObject({ swissRounds: 5, elimCutoff: 8, elimPhase: "swiss" });
  });

  it("restores a legacy draft that reviewed five rounds but retained a stale three-round mirror", async () => {
    await startSettings();
    change("Tournament Rounds", "5");
    const stale = draft();
    stale.data.swissRounds = 3;
    cleanup();
    writeDraft(draftKey, stale);
    render(<TournamentWizard open onClose={vi.fn()} />);
    expect((screen.getByLabelText("Tournament Rounds") as HTMLSelectElement).value).toBe("5");
    expect(draft().data.swissRounds).toBe(5);
    finishReview();
    await create();
    expect(listTournaments()[0]).toMatchObject({ rounds: 5, swissRounds: 5 });
  });

  it.each([8, 31, 64, 100])("projects the shared attendance cutoff for a capacity of %i", async (capacity) => {
    await startSettings();
    const fixture = draft();
    fixture.data.maxPlayers = capacity;
    fixture.data.rounds = 5;
    fixture.data.swissRounds = 3;
    fixture.step = 6;
    cleanup();
    writeDraft(draftKey, fixture);
    render(<TournamentWizard open onClose={vi.fn()} />);
    const cut = capacity === 8 ? 8 : capacity === 31 ? 16 : 64;
    const knockoutRounds = capacity === 8 ? 3 : capacity === 31 ? 4 : 6;
    expect(screen.getByText(`5 Swiss rounds → Top ${cut} advance → ${knockoutRounds} knockout rounds`)).toBeTruthy();
    expect(screen.getByText(new RegExp(`Based on up to ${capacity} players`))).toBeTruthy();
  });

  it("recalculates the projected cut when capacity changes and clamps a previously selected larger cut", async () => {
    await startSettings();
    change("Tournament Rounds", "5");
    change("Maximum Players", "8");
    expect(screen.getByText("5 Swiss rounds → Top 8 advance → 3 knockout rounds")).toBeTruthy();
    change("Maximum Players", "100");
    change("Planned qualifying cut", "64");
    change("Maximum Players", "8");
    expect(selectedOption("Planned qualifying cut").textContent).toBe("Top 8 advance");
    finishReview();
    await create();
    expect(listTournaments()[0]).toMatchObject({ rounds: 5, swissRounds: 5, elimCutoff: 8 });
  });

  it.each(["light", "dark"])("marks selected time, platform and rating category without relying on color in %s theme", async (theme) => {
    mocks.theme = theme;
    await startSettings();
    next();
    const time = screen.getByRole("button", { name: /10\+5\s*Rapid/ });
    expect(time.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(time);
    expect(time.getAttribute("aria-pressed")).toBe("true");
    expect(time.querySelector("svg.lucide-check")).toBeTruthy();
    next();
    const platform = screen.getByRole("button", { name: /Chess\.com\s*Live Rapid and Blitz ratings/ });
    const rapid = screen.getByRole("button", { name: /rapid\s*Longer online games/ });
    for (const option of [platform, rapid]) {
      expect(option.getAttribute("aria-pressed")).toBe("true");
      expect(option.querySelector("svg.lucide-check")).toBeTruthy();
    }
    const lichess = screen.getByRole("button", { name: /Lichess\s*Lichess rating source/ });
    fireEvent.click(lichess);
    expect(platform.getAttribute("aria-pressed")).toBe("false");
    expect(platform.querySelector("svg.lucide-check")).toBeNull();
    expect(lichess.getAttribute("aria-pressed")).toBe("true");
    if (theme === "dark") expect((lichess.firstElementChild as HTMLElement).style.color).toBe("rgb(168, 218, 181)");
  });

  it("keeps one textual mobile counter while navigating backwards and restoring the draft", async () => {
    await startSettings();
    expect(screen.getAllByText("Step 4 of 8")).toHaveLength(1);
    // Desktop hero progress remains available, but the old duplicate mobile eyebrow is gone.
    const mobileEyebrows = Array.from(document.querySelectorAll("p.lg\\:hidden")).filter((element) => /setup.*of|Step.*of/.test(element.textContent ?? ""));
    expect(mobileEyebrows).toHaveLength(0);
    back();
    expect(screen.getAllByText("Step 3 of 8")).toHaveLength(1);
    const restored = draft();
    cleanup();
    writeDraft(draftKey, restored);
    render(<TournamentWizard open onClose={vi.fn()} />);
    expect(screen.getAllByText("Step 3 of 8")).toHaveLength(1);
  });

  it.each(["Quickstart", "Quads"])("preserves the %s setup and excludes Swiss-elimination fields from its saved config", async (mode) => {
    await startSettings(mode);
    expect(screen.queryByLabelText("Planned qualifying cut")).toBeNull();
    if (mode === "Quads") expect((screen.getByLabelText("Tournament Rounds") as HTMLSelectElement).disabled).toBe(true);
    finishReview(mode);
    await create();
    const saved = listTournaments()[0];
    expect(saved).toMatchObject({ entryMode: mode === "Quads" ? "quads" : "quickstart", format: mode === "Quads" ? "quads" : "swiss", rounds: mode === "Quads" ? 3 : 5, maxPlayers: 16, timeBase: 10, timeIncrement: 5 });
    expect(saved).not.toHaveProperty("swissPhaseRounds");
    expect(saved).not.toHaveProperty("swissRounds");
    expect(saved).not.toHaveProperty("elimCutoff");
  });

  it.each(["doubleswiss", "roundrobin", "elimination"])("preserves %s when switching away from Large Event", async (format) => {
    await startSettings();
    change("Tournament Rounds", "5");
    change("Planned qualifying cut", "8");
    change("Tournament Format", format);
    expect(screen.queryByLabelText("Planned qualifying cut")).toBeNull();
    finishReview();
    await create();
    const saved = listTournaments()[0];
    expect(saved.entryMode).toBe("large_event");
    expect(saved.format).toBe(format);
    expect(saved.rounds).toBe(format === "roundrobin" ? 99 : format === "doubleswiss" ? 7 : 5);
    expect(saved).not.toHaveProperty("swissPhaseRounds");
    expect(saved).not.toHaveProperty("swissRounds");
    expect(saved).not.toHaveProperty("elimCutoff");
  });

  it("sends the same qualification count and planned cut in the signed-in history payload", async () => {
    mocks.user = { id: "123", isGuest: false, displayName: "Audit Host" };
    await startSettings();
    change("Tournament Rounds", "5");
    change("Planned qualifying cut", "8");
    finishReview();
    await create();
    expect(mocks.loginAsGuest).not.toHaveBeenCalled();
    const call = mocks.authFetch.mock.calls.find(([url]) => url === "/api/auth/user/tournaments");
    expect(call).toBeTruthy();
    const payload = JSON.parse(String((call?.[1] as RequestInit).body));
    expect(payload).toMatchObject({ rounds: 5, swissPhaseRounds: 5, swissRounds: 5, elimCutoff: 8 });
    expect(payload.config).toMatchObject({ entryMode: "large_event", rounds: 5, swissPhaseRounds: 5, swissRounds: 5, elimCutoff: 8, maxPlayers: 100 });
  });
});
