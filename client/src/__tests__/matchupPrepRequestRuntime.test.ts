// @vitest-environment jsdom
import { createElement } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Route } from "wouter";
import type { ActiveScoutRequest, PrepErrorPayload, Provider, ScoutFormatFilter, ScoutReportV3 } from "../../../shared/prepTypes";
import { activeScoutRequestFromQuery, createActiveScoutRequest, scoutRequestCacheKey, scoutRequestRoute } from "../../../shared/scoutRequest";
import { buildCachedPrepAnalysisReport } from "../../../server/prep/buildReport";
import { makeLaunchGames } from "../../../server/prep/__fixtures__/launchFixtures";

const authState = vi.hoisted(() => ({ user: null as { id: number } | null, saved: [] as unknown[] }));

vi.mock("@/lib/apiFetch", () => ({ authFetch: vi.fn() }));
vi.mock("@/contexts/ThemeContext", () => ({ useTheme: () => ({ theme: "light" }) }));
vi.mock("@/context/AuthContext", () => ({ useAuthContext: () => ({ user: authState.user }) }));
vi.mock("@/components/NavLogo", () => ({ NavLogo: () => null }));
vi.mock("@/components/AvatarNavDropdown", () => ({ AvatarNavDropdown: () => null }));
vi.mock("@/hooks/useOpponentProfile", () => ({ useOpponentProfile: () => ({ profile: null }), countryCodeToFlag: () => "" }));
vi.mock("@/components/ChessLineViewer", () => ({ default: () => null }));
vi.mock("@/components/ChessPracticeBoard", () => ({ default: () => null }));
vi.mock("react-chessboard", () => ({ Chessboard: () => null }));
vi.mock("@/components/prep/PrepExportCard", () => ({ PrepExportCard: () => null }));
// Keep the request/route lifecycle real; isolate report presentation owned by another patch.
vi.mock("@/components/prep/V3ScoutReportTab", () => ({
  V3ScoutReportTab: ({ report }: { report: ScoutReportV3 }) => createElement("div", { "data-testid": "resolved-report" },
    `${report.opponent.username} | ${report.provider} | ${report.reportSnapshot?.activeRequest.formats.join("+")} | ${report.dataQuality.parsed} games | rating ${report.opponent.avgRating} | ${Object.keys(report.opponent.timeControlSplit).join("+")}`),
}));

import { authFetch } from "@/lib/apiFetch";
import MatchupPrep from "@/pages/MatchupPrep";
import { getRecentlyScouted } from "@/lib/recentlyScouted";

type Pending = {
  url: URL;
  signal: AbortSignal;
  resolve: (response: Response) => void;
  reject: (error: Error) => void;
};
let pending: Pending[];

function requestFor(format: ScoutFormatFilter = "all", platform: Provider = "chesscom", displayUsername = "humblelowkey"): ActiveScoutRequest {
  return createActiveScoutRequest({ platform, displayUsername, format }, "2026-11-30T00:00:00.000Z");
}

function fixture(request: ActiveScoutRequest, games = 30): ScoutReportV3 {
  const sampledFormat = request.formats.length === 1 ? request.formats[0] : "blitz";
  return {
    version: 3,
    engineVersion: "controlled-test",
    provider: request.platform,
    opponent: { username: request.normalizedUsername, record: { white: { w: 4, d: 1, l: 9 }, black: { w: 10, d: 0, l: 6 } }, avgRating: sampledFormat === "rapid" ? 1900 : 1700, timeControlSplit: { [sampledFormat]: { games, score: 0.5 } } },
    dataQuality: { requested: 30, fetched: games, parsed: games, quarantined: 0, excluded: {}, ratedShare: 1, window: { from: "2026-11-01", to: "2026-11-30" }, grade: "A", notes: [] },
    openingForecast: { white: [], black: [] },
    insights: [],
    sections: { matchupSummary: [], strengths: [], weaknesses: [], weakSignals: [], ifYouHaveWhite: [], ifYouHaveBlack: [], deviationPoints: [], behavior: [], prepChecklist: [] },
    guardLog: { droppedInsights: 0, reasons: {} },
    generatedAt: "2026-11-30T00:00:00.000Z",
    reportSnapshot: { id: scoutRequestCacheKey(request), activeRequest: request, createdAt: "2026-11-30T00:00:00.000Z" },
  };
}

function mount(route = scoutRequestRoute(requestFor())) {
  window.history.replaceState(null, "", route);
  // One route keeps this component mounted across query, player, and /prep transitions.
  return render(createElement(Route, { path: "/prep/:username?", component: MatchupPrep }));
}

async function go(route: string) {
  await act(async () => { window.history.pushState(null, "", route); });
}

async function complete(index: number, report?: ScoutReportV3) {
  const item = pending[index];
  const request = activeScoutRequestFromQuery(decodeURIComponent(item.url.pathname.split("/").at(-1)!), item.url.searchParams);
  await act(async () => { item.resolve({ ok: true, json: async () => report ?? fixture(request) } as Response); });
}

async function fail(index: number, code: PrepErrorPayload["error"] = "NO_ELIGIBLE_GAMES") {
  await act(async () => { pending[index].resolve({ ok: false, status: 422, json: async () => ({ error: code, message: "controlled failure" }) } as Response); });
}

async function submit(format?: ScoutFormatFilter) {
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Scout opponent filters" }));
  if (format) await user.click(screen.getByTestId(`tc-filter-${format}`));
  await user.click(screen.getByRole("button", { name: "Run scout" }));
  expect(screen.queryByRole("menu")).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Scout opponent filters" }));
}

beforeEach(() => {
  localStorage.clear();
  pending = [];
  authState.user = null;
  authState.saved = [];
  vi.mocked(authFetch).mockReset();
  vi.mocked(authFetch).mockImplementation((input, options) => {
    const url = new URL(String(input), window.location.origin);
    if (url.pathname === "/api/prep/saved") return Promise.resolve({ ok: true, json: async () => ({ reports: authState.saved }) } as Response);
    return new Promise<Response>((resolve, reject) => {
      pending.push({ url, signal: options!.signal as AbortSignal, resolve, reject });
    });
  });
  // Radix uses these browser pointer APIs; no production code/dependencies changed.
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
});

afterEach(() => { cleanup(); });

describe("Matchup Prep submitted request runtime", () => {
  it("does not refetch or clear a resolved report for explorer-only URL state changes", async () => {
    mount();
    await complete(0);
    const report = screen.getByTestId("resolved-report").textContent;
    const params = new URLSearchParams(window.location.search);
    params.set("explorerColor", "black");
    params.set("explorer", JSON.stringify({ version: 1, playerColor: "black", orientation: "white", selectedPath: ["d4"], selectedPly: 1, reportCacheKey: scoutRequestCacheKey(requestFor()) }));
    await go(`${window.location.pathname}?${params}#opening-forecast`);
    expect(pending).toHaveLength(1);
    expect(screen.getByTestId("resolved-report").textContent).toBe(report);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it.each(["chesscom", "lichess"] as const)("resolves every direct-link format on %s with a normalized API/cache identity", async (platform) => {
    for (const format of ["all", "rapid", "blitz", "bullet"] as const) {
      const request = requestFor(format, platform, "HumbleLowKey");
      const view = mount(scoutRequestRoute(request));
      const index = pending.length - 1;
      expect(pending[index].url.pathname).toBe("/api/prep/humblelowkey");
      expect(pending[index].url.searchParams.get("provider")).toBe(platform);
      expect(pending[index].url.searchParams.get("tc")).toBe(format);
      expect(pending[index].url.searchParams.get("schema")).toBe("3");
      expect(screen.getByRole("status").textContent).toContain(format === "all" ? "All formats" : format.replace(/^./, character => character.toUpperCase()));
      await complete(index);
      expect(screen.getByTestId("resolved-report").textContent).toContain(`${platform} | ${request.formats.join("+")} | 30 games`);
      view.unmount();
    }
  });

  it.each(["chesscom", "lichess"] as const)("renders the actual server-filtered format sample from mixed %s fixtures", async (platform) => {
    const raw = makeLaunchGames({ count: 30, provider: platform, username: "humblelowkey", spacingDays: 1 });
    mount(scoutRequestRoute(requestFor("all", platform)));
    for (const [index, format] of (["all", "rapid", "blitz", "all"] as const).entries()) {
      if (index) await go(scoutRequestRoute(requestFor(format, platform)));
      const item = pending[index];
      const request = activeScoutRequestFromQuery("humblelowkey", item.url.searchParams);
      const cached = buildCachedPrepAnalysisReport(platform, request.normalizedUsername, raw, {
        maxGames: request.maxGames, months: 24, timeClasses: request.formats, ratedOnly: true,
      }, scoutRequestCacheKey(request), request);
      expect(cached.analysisSnapshot.sourceGames.every(game => request.formats.includes(game.timeControl as "rapid" | "blitz" | "bullet"))).toBe(true);
      expect(cached.report.dataQuality.parsed).toBe(format === "all" ? 30 : 10);
      await complete(index, cached.report);
      expect(screen.getByTestId("resolved-report").textContent).toContain(`${platform} | ${request.formats.join("+")} | ${format === "all" ? 30 : 10} games`);
      expect(screen.queryByRole("alert")).toBeNull();
    }
  });

  it("submits All → Rapid → Blitz → All without reloading and removes the previous report while pending", async () => {
    mount();
    await complete(0);
    for (const [index, format] of (["rapid", "blitz", "all"] as const).entries()) {
      await submit(format);
      expect(pending).toHaveLength(index + 2);
      expect(window.location.search).toContain(`tc=${format}`);
      expect(screen.queryByTestId("resolved-report")).toBeNull();
      expect(screen.getByRole("status").textContent).toContain(`humblelowkey · Chess.com · ${format === "all" ? "All formats" : format.replace(/^./, character => character.toUpperCase())}`);
      await complete(index + 1);
      const text = screen.getByTestId("resolved-report").textContent;
      expect(text).toContain(format === "all" ? "rapid+blitz+bullet" : `| ${format} |`);
      expect(text).toContain(format === "rapid" ? "rating 1900" : "rating 1700");
    }
  });

  it("allows a newer format submission while the earlier report is still loading", async () => {
    mount();
    await submit("rapid");
    await submit("blitz");
    expect(pending).toHaveLength(3);
    expect(pending[0].signal.aborted).toBe(true);
    expect(pending[1].signal.aborted).toBe(true);
    await complete(2);
    await complete(1);
    await complete(0);
    expect(screen.getByTestId("resolved-report").textContent).toContain("| blitz | 30 games");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps the latest player/provider submission even if the previous player finishes later", async () => {
    mount();
    fireEvent.change(screen.getByRole("textbox"), { target: { value: " AnotherPlayer " } });
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Scout opponent filters" }));
    await user.click(screen.getByRole("menuitemradio", { name: "Lichess" }));
    await user.click(screen.getByTestId("tc-filter-rapid"));
    await user.click(screen.getByRole("button", { name: "Run scout" }));
    await user.keyboard("{Escape}");
    expect(pending[1].url.pathname).toBe("/api/prep/anotherplayer");
    expect(screen.getByRole("status").textContent).toContain("AnotherPlayer · Lichess · Rapid");
    await complete(1);
    await complete(0);
    expect(screen.getByTestId("resolved-report").textContent).toContain("anotherplayer | lichess | rapid");
    expect(getRecentlyScouted()).toHaveLength(1);
    expect(getRecentlyScouted()[0]).toMatchObject({ username: "AnotherPlayer", provider: "lichess", formats: ["rapid"] });
  });

  it("reloads the current URL into the same player/provider/format and report content", async () => {
    const route = scoutRequestRoute(requestFor("rapid", "lichess"));
    const view = mount(route);
    await complete(0);
    const beforeReload = screen.getByTestId("resolved-report").textContent;
    view.unmount();
    mount(`${window.location.pathname}${window.location.search}`);
    await complete(1);
    expect(screen.getByTestId("resolved-report").textContent).toBe(beforeReload);
  });

  it("preserves saved-panel navigation and its provider/format identity", async () => {
    authState.user = { id: 1 };
    const request = requestFor();
    const savedRequest = requestFor("rapid", "lichess");
    const meta = (id: number, identity: ActiveScoutRequest) => ({ id, opponentUsername: identity.normalizedUsername, opponentName: null, winRate: null, gamesAnalyzed: 30, prepLinesCount: 0, savedAt: "2026-11-30T00:00:00.000Z", identity });
    authState.saved = [meta(1, request), meta(2, savedRequest)];
    mount();
    await complete(0);
    await userEvent.setup().click(screen.getByRole("button", { name: "Saved report" }));
    await userEvent.setup().click(screen.getByRole("button", { name: /humblelowkey.*Lichess/ }));
    expect(window.location.search).toBe("?provider=lichess&tc=rapid");
    expect(screen.queryByTestId("resolved-report")).toBeNull();
    await complete(1);
    expect(screen.getByTestId("resolved-report").textContent).toContain("lichess | rapid");
  });

  it("restores recent scout chips with their provider/format instead of draft defaults", async () => {
    mount(scoutRequestRoute(requestFor("rapid", "lichess")));
    await complete(0);
    await go("/prep");
    await userEvent.setup().click(screen.getByRole("button", { name: /humblelowkey/ }));
    expect(pending[1].url.searchParams.get("provider")).toBe("lichess");
    expect(pending[1].url.searchParams.get("tc")).toBe("rapid");
    await complete(1);
    expect(screen.getByTestId("resolved-report").textContent).toContain("lichess | rapid");
  });

  it("ignores a stale HTTP error whose JSON completes after the latest success", async () => {
    mount();
    let resolveBody!: (body: PrepErrorPayload) => void;
    await act(async () => { pending[0].resolve({ ok: false, status: 404, json: () => new Promise(resolve => { resolveBody = resolve; }) } as Response); });
    await go(scoutRequestRoute(requestFor("rapid")));
    await complete(1);
    await act(async () => { resolveBody({ error: "PLAYER_NOT_FOUND", message: "old request" }); });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByTestId("resolved-report").textContent).toContain("| rapid |");
  });

  it.each(["success", "http-error", "rejection"] as const)("keeps latest loading active after stale %s", async (outcome) => {
    mount();
    await go(scoutRequestRoute(requestFor("rapid")));
    if (outcome === "success") await complete(0);
    else if (outcome === "http-error") await fail(0);
    else await act(async () => { pending[0].reject(new Error("old network failure")); });
    expect(screen.getByRole("status").textContent).toContain("Rapid");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByTestId("resolved-report")).toBeNull();
    await complete(1);
  });

  it("invalidates an earlier success already waiting on JSON decoding", async () => {
    mount();
    let resolveBody!: (report: ScoutReportV3) => void;
    await act(async () => { pending[0].resolve({ ok: true, json: () => new Promise(resolve => { resolveBody = resolve; }) } as Response); });
    await go(scoutRequestRoute(requestFor("rapid")));
    await complete(1);
    await act(async () => { resolveBody(fixture(requestFor())); });
    expect(screen.getByTestId("resolved-report").textContent).toContain("| rapid |");
  });

  it("reacts to query-only browser Back and Forward with the same report identity", async () => {
    mount();
    await complete(0);
    await go(scoutRequestRoute(requestFor("rapid", "lichess")));
    await complete(1);
    await act(async () => { window.history.back(); });
    await waitFor(() => expect(pending).toHaveLength(3));
    expect(pending[2].url.searchParams.get("provider")).toBe("chesscom");
    expect(pending[2].url.searchParams.get("tc")).toBe("all");
    await complete(2);
    await act(async () => { window.history.forward(); });
    await waitFor(() => expect(pending).toHaveLength(4));
    expect(pending[3].url.searchParams.get("provider")).toBe("lichess");
    expect(pending[3].url.searchParams.get("tc")).toBe("rapid");
    await complete(3);
    expect(screen.getByTestId("resolved-report").textContent).toContain("lichess | rapid");
  });

  it.each([false, true])("clears /prep and cancels prior completions (already resolved: %s)", async (resolved) => {
    mount();
    if (resolved) await complete(0);
    await go("/prep");
    expect(screen.getByText("Prepare for your next match")).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByTestId("resolved-report")).toBeNull();
    expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("");
    if (!resolved) {
      expect(pending[0].signal.aborted).toBe(true);
      await complete(0);
      expect(screen.queryByTestId("resolved-report")).toBeNull();
      expect(screen.getByText("Prepare for your next match")).toBeTruthy();
    }
  });

  it.each(["NO_ELIGIBLE_GAMES", "UPSTREAM_TIMEOUT"] as const)("shows %s for the submitted player/provider/format, not edited drafts", async (code) => {
    mount(scoutRequestRoute(requestFor("rapid", "lichess")));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "draft-not-submitted" } });
    await fail(0, code);
    expect(screen.getByRole("alert").textContent).toContain("humblelowkey · Lichess · Rapid");
    expect(screen.getByRole("alert").textContent).not.toContain("draft-not-submitted");
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    expect(pending[1].url.pathname).toBe("/api/prep/humblelowkey");
    expect(pending[1].url.searchParams.get("tc")).toBe("rapid");
    await complete(1);
  });

  it("Use All formats updates the URL and request together for the failed identity", async () => {
    mount(scoutRequestRoute(requestFor("rapid", "lichess")));
    await fail(0);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "draft-not-submitted" } });
    await userEvent.setup().click(screen.getByRole("button", { name: "Use All formats" }));
    expect(window.location.search).toBe("?provider=lichess&tc=all");
    expect(pending[1].url.pathname).toBe("/api/prep/humblelowkey");
    await complete(1);
    expect(screen.getByTestId("resolved-report").textContent).toContain("lichess | rapid+blitz+bullet");
  });

  it("preserves same-route submissions and explicit refresh of the resolved identity", async () => {
    mount();
    await complete(0);
    await submit();
    expect(pending).toHaveLength(2);
    expect(screen.queryByTestId("resolved-report")).toBeNull();
    await complete(1);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "another-draft" } });
    await userEvent.setup().click(screen.getByRole("button", { name: "Refresh report" }));
    expect(pending[2].url.pathname).toBe("/api/prep/humblelowkey");
    expect(pending[2].url.searchParams.get("refresh")).toBe("true");
    expect(screen.getByTestId("resolved-report")).toBeTruthy();
    await complete(2);
  });

  it("does not leave an old report visible if a same-identity refresh fails", async () => {
    mount();
    await complete(0);
    await userEvent.setup().click(screen.getByRole("button", { name: "Refresh report" }));
    await fail(1, "UPSTREAM_TIMEOUT");
    expect(screen.queryByTestId("resolved-report")).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain("All formats");
  });

  it("renders a zero-game successful response as the requested format's empty outcome", async () => {
    mount(scoutRequestRoute(requestFor("bullet")));
    await complete(0, fixture(requestFor("bullet"), 0));
    expect(screen.queryByTestId("resolved-report")).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain("humblelowkey · Chess.com · Bullet");
    expect(screen.getByRole("alert").textContent).toContain("No eligible games");
  });

  it.each(["player", "provider", "formats", "snapshot-id", "missing-snapshot", "ineligible-sample"] as const)("rejects mismatched %s responses instead of rendering them", async (mismatch) => {
    const request = requestFor("rapid");
    mount(scoutRequestRoute(request));
    const report = fixture(request);
    if (mismatch === "player") report.opponent.username = "different-player";
    if (mismatch === "provider") report.provider = "lichess";
    if (mismatch === "formats") report.reportSnapshot!.activeRequest = requestFor("blitz");
    if (mismatch === "snapshot-id") report.reportSnapshot!.id = scoutRequestCacheKey(requestFor("all"));
    if (mismatch === "missing-snapshot") delete report.reportSnapshot;
    if (mismatch === "ineligible-sample") report.opponent.timeControlSplit = { blitz: { games: 30, score: 0.5 } };
    await complete(0, report);
    expect(screen.queryByTestId("resolved-report")).toBeNull();
    expect(screen.getByRole("alert").textContent).toContain("did not match");
    expect(screen.getByRole("alert").textContent).toContain("Chess.com · Rapid");
  });

  it("cancels on unmount even when authFetch ignores the signal", async () => {
    const view = mount();
    view.unmount();
    expect(pending[0].signal.aborted).toBe(true);
    await complete(0);
    expect(getRecentlyScouted()).toEqual([]);
  });
});
