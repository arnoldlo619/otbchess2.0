// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createResultHistoryEntry, useDirectorState, type DirectorState } from "../client/src/lib/directorState";
import { getQualificationPreview, publishLargeEventBracket } from "../client/src/lib/largeEvent";
import { largeEventSwissFixture } from "./fixtures/large-event-audit";

const initialState: DirectorState = {
  tournamentId: "director-edit-persist",
  tournamentName: "Director edit persistence",
  totalRounds: 3,
  format: "swiss",
  status: "in_progress",
  currentRound: 1,
  roundMinutes: 25,
  players: [
    { id: "p1", name: "Alex Player", username: "alex", elo: 1500, pairingRating: 1500, ratingSource: "rapid" },
    { id: "p2", name: "Blair Player", username: "blair", elo: 1450, pairingRating: 1450, ratingSource: "rapid" },
    { id: "p3", name: "Casey Player", username: "casey", elo: 1400, pairingRating: 1400, ratingSource: "rapid" },
    { id: "p4", name: "Devon Player", username: "devon", elo: 1350, pairingRating: 1350, ratingSource: "rapid" },
  ],
  rounds: [{
    number: 1,
    status: "in_progress",
    games: [
      { id: "board-1", round: 1, board: 1, whiteId: "p1", blackId: "p2", result: "*" },
      { id: "board-2", round: 1, board: 2, whiteId: "p3", blackId: "p4", result: "*" },
    ],
  }],
};

const cacheKey = (state: DirectorState) => `otb-director-state-v3-${state.tournamentId}`;

function cache(state: DirectorState, metadata: { serverRevision?: number; pendingServerSave?: boolean } = {}) {
  localStorage.setItem(cacheKey(state), JSON.stringify({
    schemaVersion: 3,
    // Deliberately later than SQL's timestamp (and even the browser clock).
    savedAt: "2099-12-06T00:00:00.900Z",
    state,
    ...metadata,
  }));
}

const readCache = (state: DirectorState) => JSON.parse(localStorage.getItem(cacheKey(state))!);

async function settle() {
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
}

function stateResponse(state: DirectorState, revision: number) {
  return new Response(JSON.stringify({ state, revision, updatedAt: "2026-12-06T00:00:00.000Z" }), { status: 200 });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

function DirectorStateHarness() {
  const { state, updatePlayer, replaceRoundGames } = useDirectorState("director-edit-persist");
  const player = state.players.find((candidate) => candidate.id === "p1");

  return (
    <div>
      <output data-testid="player-name">{player?.name ?? "loading"}</output>
      <button type="button" onClick={() => updatePlayer("p1", { name: "Alex Edited", manualPairingRating: 1600, pairingRating: 1600, ratingSource: "manual" })}>
        Save player edit
      </button>
      <button type="button" onClick={() => replaceRoundGames([
        { ...initialState.rounds[0].games[0], whiteId: "p4" },
        { ...initialState.rounds[0].games[1], blackId: "p1" },
      ])}>
        Save pairing swap
      </button>
    </div>
  );
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("Director state persistence", () => {
  it("writes edited players and pairing swaps through the revision-protected state endpoint", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ state: initialState, updatedAt: "2026-10-06T00:00:00.000Z", revision: 7 }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ ok: true, revision: 8 }),
      });
    vi.stubGlobal("fetch", fetchMock);

    render(<DirectorStateHarness />);

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByTestId("player-name").textContent).toBe("Alex Player");
    fireEvent.click(screen.getByRole("button", { name: "Save player edit" }));
    fireEvent.click(screen.getByRole("button", { name: "Save pairing swap" }));

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_600);
      await Promise.resolve();
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenLastCalledWith(
      "/api/tournament/director-edit-persist/state",
      expect.objectContaining({ method: "PUT" }),
    );

    const request = fetchMock.mock.calls[1][1] as RequestInit;
    const saved = JSON.parse(String(request.body)) as { state: DirectorState; baseRevision: number };
    expect(saved.baseRevision).toBe(7);
    expect(saved.state.players.find((player) => player.id === "p1")).toEqual(expect.objectContaining({
      name: "Alex Edited",
      manualPairingRating: 1600,
      pairingRating: 1600,
      ratingSource: "manual",
    }));
    expect(saved.state.rounds[0].games).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "board-1", whiteId: "p4", blackId: "p2" }),
      expect.objectContaining({ id: "board-2", whiteId: "p3", blackId: "p1" }),
    ]));
  });

  it.each([
    { label: "legacy cache without sync metadata", metadata: {} },
    { label: "older confirmed revision", metadata: { serverRevision: 5, pendingServerSave: false } },
    { label: "equal confirmed revision with mismatched content", metadata: { serverRevision: 6, pendingServerSave: false } },
  ])("hydrates canonical QF results over later browser timestamps: $label", async ({ metadata }) => {
    vi.useFakeTimers();
    const fixture = largeEventSwissFixture();
    const published = publishLargeEventBracket(fixture, getQualificationPreview(fixture, 8)).state;
    const qf = published.rounds.at(-1)!;
    const canonical: DirectorState = {
      ...published,
      rounds: published.rounds.map(round => round.number === qf.number ? {
        ...round,
        games: round.games.map((game, index) => ({ ...game, result: index === 0 ? "½-½" : "1-0" })),
      } : round),
      resultHistory: qf.games.map((game, index) => createResultHistoryEntry(
        game, index === 0 ? "½-½" : "1-0", { id: "qa-host", displayName: "QA Director" }, index,
      )),
    };
    const stale: DirectorState = {
      ...canonical,
      rounds: canonical.rounds.map(round => round.number === qf.number ? {
        ...round,
        games: round.games.map((game, index) => index === 3 ? { ...game, result: "*" } : game),
      } : round),
      resultHistory: canonical.resultHistory!.slice(0, 3),
    };
    cache(stale, metadata);
    const fetchMock = vi.fn(async (_url: string, options?: RequestInit) => {
      if (options?.method !== "PUT") return stateResponse(canonical, 6);
      const payload = JSON.parse(String(options.body));
      return stateResponse(payload.state, 7);
    });
    vi.stubGlobal("fetch", fetchMock);
    const { result, unmount } = renderHook(() => useDirectorState(canonical.tournamentId));
    await settle();
    expect(result.current.state.rounds.at(-1)!.games[3].result).toBe("1-0");
    expect(readCache(canonical)).toMatchObject({ serverRevision: 6, pendingServerSave: false, state: canonical });
    expect(result.current.canGenerateNext).toBe(false); // Draw still needs a ruling.
    await act(async () => {
      expect(result.current.resolveTiebreak(qf.games[0].id, qf.games[0].whiteId, "QA playoff winner").applied).toBe(true);
    });
    expect(result.current.canGenerateNext).toBe(true);
    const put = fetchMock.mock.calls.find(([, options]) => options?.method === "PUT")!;
    const payload = JSON.parse(String(put[1]!.body));
    expect(payload.baseRevision).toBe(6);
    expect(payload.state.rounds.at(-1).games[3].result).toBe("1-0");
    expect(payload.state.resultHistory).toEqual(expect.arrayContaining(canonical.resultHistory!));
    expect(readCache(canonical)).toMatchObject({ serverRevision: 7, pendingServerSave: false });
    unmount();
    const reloaded = renderHook(() => useDirectorState(canonical.tournamentId));
    expect(reloaded.result.current.state.rounds.at(-1)!.games[3].result).toBe("1-0");
  });

  it("retains pending offline content at the same revision, then persists the ACK before the cache debounce", async () => {
    vi.useFakeTimers();
    const edited = { ...initialState, tournamentName: "Offline director edit" };
    cache(edited, { serverRevision: 7, pendingServerSave: true });
    const fetchMock = vi.fn(async (_url: string, options?: RequestInit) => options?.method === "PUT"
      ? stateResponse(JSON.parse(String(options.body)).state, 8)
      : stateResponse(initialState, 7));
    vi.stubGlobal("fetch", fetchMock);
    const { result, unmount } = renderHook(() => useDirectorState(initialState.tournamentId));
    await settle();
    expect(result.current.state).toEqual(edited);
    expect(readCache(edited)).toMatchObject({ serverRevision: 7, pendingServerSave: true });
    await act(async () => { expect(await result.current.flushStateToServer(result.current.state)).toBe(true); });
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]!.body)).baseRevision).toBe(7);
    expect(readCache(edited)).toMatchObject({ serverRevision: 8, pendingServerSave: false, state: edited });
    unmount(); // No 300ms timer has run.
    const reloaded = renderHook(() => useDirectorState(initialState.tournamentId));
    expect(reloaded.result.current.state).toEqual(edited);
  });

  it("does not schedule a perpetual autosave loop from content-identical ACK objects", async () => {
    vi.useFakeTimers();
    cache(initialState, { serverRevision: 7, pendingServerSave: false });
    const fetchMock = vi.fn(async (_url: string, options?: RequestInit) => options?.method === "PUT"
      ? stateResponse(JSON.parse(String(options.body)).state, 8)
      : stateResponse(initialState, 7));
    vi.stubGlobal("fetch", fetchMock);
    renderHook(() => useDirectorState(initialState.tournamentId));
    await settle();
    await act(async () => { await vi.advanceTimersByTimeAsync(1_600); });
    await act(async () => { await vi.advanceTimersByTimeAsync(6_000); });
    expect(fetchMock.mock.calls.filter(([, options]) => options?.method === "PUT")).toHaveLength(1);
    expect(readCache(initialState)).toMatchObject({ serverRevision: 8, pendingServerSave: false });
  });

  it("clears pending metadata when a GET confirms identical content after a lost ACK", async () => {
    cache(initialState, { serverRevision: 6, pendingServerSave: true });
    vi.stubGlobal("fetch", vi.fn(async () => stateResponse(initialState, 7)));
    const { result } = renderHook(() => useDirectorState(initialState.tournamentId));
    await settle();
    expect(result.current.state).toEqual(initialState);
    expect(readCache(initialState)).toMatchObject({ serverRevision: 7, pendingServerSave: false });
  });

  it("does not rebase pending edits onto a newer GET or 409, including queued saves and reload", async () => {
    vi.useFakeTimers();
    const edited = { ...initialState, tournamentName: "Pending offline edit" };
    cache(edited, { serverRevision: 7, pendingServerSave: true });
    const fetchMock = vi.fn(async (_url: string, options?: RequestInit) => options?.method === "PUT"
      ? new Response(JSON.stringify({ state: initialState, currentRevision: 8 }), { status: 409 })
      : stateResponse(initialState, 8));
    vi.stubGlobal("fetch", fetchMock);
    const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { result, unmount } = renderHook(() => useDirectorState(initialState.tournamentId));
    await settle();
    expect(result.current.state).toEqual(edited);
    await act(async () => {
      expect(await Promise.all([
        result.current.flushStateToServer(result.current.state),
        result.current.flushStateToServer(result.current.state),
      ])).toEqual([false, false]);
      await vi.advanceTimersByTimeAsync(1_600); // Automatic retry must use the same stale base.
    });
    expect(readCache(edited)).toMatchObject({ serverRevision: 7, pendingServerSave: true, state: edited });
    unmount();
    const reloaded = renderHook(() => useDirectorState(initialState.tournamentId));
    await settle();
    expect(reloaded.result.current.state).toEqual(edited);
    await act(async () => { expect(await reloaded.result.current.flushStateToServer(edited)).toBe(false); });
    const puts = fetchMock.mock.calls.filter(([, options]) => options?.method === "PUT");
    expect(puts).toHaveLength(4);
    expect(puts.map(([, options]) => JSON.parse(String(options!.body)).baseRevision)).toEqual([7, 7, 7, 7]);
    warning.mockRestore();
  });

  it("preserves edits made while hydration is in flight without borrowing its server revision", async () => {
    vi.useFakeTimers();
    cache(initialState, { serverRevision: 7, pendingServerSave: false });
    const hydration = deferred<Response>();
    const fetchMock = vi.fn((_url: string, options?: RequestInit) => options?.method === "PUT"
      ? Promise.resolve(new Response("{}", { status: 409 }))
      : hydration.promise);
    vi.stubGlobal("fetch", fetchMock);
    const { result } = renderHook(() => useDirectorState(initialState.tournamentId));
    act(() => result.current.updatePlayer("p1", { name: "Edited during GET" }));
    // Exercise initial cache debounce occurring before a slow GET as well.
    await act(async () => { await vi.advanceTimersByTimeAsync(350); });
    await act(async () => { hydration.resolve(stateResponse(initialState, 8)); });
    expect(result.current.state.players[0].name).toBe("Edited during GET");
    expect(readCache(initialState)).toMatchObject({ serverRevision: 7, pendingServerSave: true });
  });

  it("does not turn an unchanged legacy cache into pending edits while waiting for GET", async () => {
    vi.useFakeTimers();
    cache(initialState);
    const hydration = deferred<Response>();
    vi.stubGlobal("fetch", vi.fn(() => hydration.promise));
    const { result } = renderHook(() => useDirectorState(initialState.tournamentId));
    await act(async () => { await vi.advanceTimersByTimeAsync(350); });
    expect(readCache(initialState).pendingServerSave).toBe(false);
    const canonical = { ...initialState, tournamentName: "Newer server content" };
    await act(async () => { hydration.resolve(stateResponse(canonical, 8)); });
    expect(result.current.state).toEqual(canonical);
    expect(readCache(initialState)).toMatchObject({ serverRevision: 8, pendingServerSave: false });
  });

  it("does not roll back a confirmed write when an older in-flight GET finally returns", async () => {
    vi.useFakeTimers();
    cache(initialState, { serverRevision: 7, pendingServerSave: false });
    const hydration = deferred<Response>();
    vi.stubGlobal("fetch", vi.fn((_url: string, options?: RequestInit) => options?.method === "PUT"
      ? Promise.resolve(stateResponse(JSON.parse(String(options.body)).state, 8))
      : hydration.promise));
    const { result } = renderHook(() => useDirectorState(initialState.tournamentId));
    act(() => result.current.updatePlayer("p1", { name: "Confirmed edit" }));
    await act(async () => { expect(await result.current.flushStateToServer(result.current.state)).toBe(true); });
    await act(async () => { hydration.resolve(stateResponse(initialState, 7)); });
    expect(result.current.state.players[0].name).toBe("Confirmed edit");
    expect(readCache(initialState)).toMatchObject({ serverRevision: 8, pendingServerSave: false });
  });

  it("keeps newer local edits pending when an earlier write is acknowledged", async () => {
    vi.useFakeTimers();
    cache(initialState, { serverRevision: 7, pendingServerSave: false });
    const ack = deferred<Response>();
    vi.stubGlobal("fetch", vi.fn((_url: string, options?: RequestInit) => options?.method === "PUT"
      ? ack.promise
      : Promise.resolve(stateResponse(initialState, 7))));
    const { result } = renderHook(() => useDirectorState(initialState.tournamentId));
    await settle();
    act(() => result.current.updatePlayer("p1", { name: "First edit" }));
    const first = result.current.state;
    let saving!: Promise<boolean>;
    act(() => { saving = result.current.flushStateToServer(first); });
    await settle();
    act(() => result.current.updatePlayer("p2", { name: "Later unsaved edit" }));
    await act(async () => { ack.resolve(stateResponse(first, 8)); expect(await saving).toBe(true); });
    expect(result.current.state.players[1].name).toBe("Later unsaved edit");
    expect(readCache(initialState)).toMatchObject({ serverRevision: 8, pendingServerSave: true, state: result.current.state });
  });
});
