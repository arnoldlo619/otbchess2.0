// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  useDirectorState,
  type DirectorState,
} from "../client/src/lib/directorState";
import {
  getQualificationPreview,
  publishLargeEventBracket,
  getLargeEventOfficialResults,
} from "../client/src/lib/largeEvent";
import { largeEventSwissFixture } from "./fixtures/large-event-audit";
import {
  preserveTournamentHistory,
  type PersistedTournament,
} from "../server/largeEventPersistence";

function store(state: DirectorState) {
  localStorage.setItem(
    `otb-director-state-v3-${state.tournamentId}`,
    JSON.stringify({
      schemaVersion: 3,
      savedAt: "2026-12-06T00:00:00.000Z",
      state,
    })
  );
}
let writes: DirectorState[];
let success: boolean;
let endWrites: DirectorState[];
beforeEach(() => {
  writes = [];
  endWrites = [];
  success = true;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, options?: RequestInit) => {
      if (options?.method === "POST" && _url.endsWith("/end")) {
        const payload = JSON.parse(String(options.body));
        endWrites.push(payload.state);
        return new Response(
          JSON.stringify({
            ok: true,
            revision: writes.length + 1,
            state: {
              ...payload.state,
              status: "completed",
              officialResults: getLargeEventOfficialResults(payload.state),
            },
          }),
          { status: 200 }
        );
      }
      if (options?.method === "PUT") {
        const payload = JSON.parse(String(options.body));
        writes.push(payload.state);
        return new Response(
          JSON.stringify(
            success
              ? { ok: true, revision: writes.length, state: payload.state }
              : { error: "failed" }
          ),
          { status: success ? 200 : 409 }
        );
      }
      return new Response("{}", { status: 404 });
    })
  );
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe("Large Event director runtime", () => {
  it("does not auto-publish when the host generates after Swiss qualification", () => {
    const state = largeEventSwissFixture();
    store(state);
    const { result } = renderHook(() => useDirectorState(state.tournamentId));
    act(() => {
      result.current.generateNextRound();
    });
    expect(result.current.state.elimPhase).toBe("swiss");
    expect(result.current.state.rounds).toHaveLength(5);
    expect(result.current.canGenerateNext).toBe(false);
  });
  it("awaits a server-confirmed exact reviewed field before publishing player state", async () => {
    const state = largeEventSwissFixture();
    store(state);
    const preview = getQualificationPreview(state, 8);
    const { result } = renderHook(() => useDirectorState(state.tournamentId));
    await act(async () => {
      const outcome = await result.current.publishBracket(preview);
      expect(outcome.applied).toBe(true);
    });
    expect(writes).toHaveLength(1);
    expect(writes[0].bracketPublication!.playerIds).toEqual(preview.playerIds);
    expect(result.current.state.bracketPublication!.playerIds).toEqual(
      preview.playerIds
    );
    expect(result.current.state.elimPhase).toBe("elimination");
    await act(async () => {
      const retry = await result.current.publishBracket(preview);
      expect(retry.applied && retry.alreadyCommitted).toBe(true);
    });
    expect(writes).toHaveLength(1);
  });
  it("keeps Swiss history and the unpublished field when server confirmation fails", async () => {
    const state = largeEventSwissFixture();
    store(state);
    success = false;
    const { result } = renderHook(() => useDirectorState(state.tournamentId));
    await act(async () => {
      const outcome = await result.current.publishBracket(
        getQualificationPreview(state, 8)
      );
      expect(outcome.applied).toBe(false);
    });
    expect(result.current.state.elimPhase).toBe("swiss");
    expect(result.current.state.rounds).toEqual(state.rounds);
    expect(result.current.publishingBracket).toBe(false);
  });
  it("blocks next round and completion on a drawn quarterfinal, preserves both players across reload", async () => {
    const fixture = largeEventSwissFixture();
    const published = publishLargeEventBracket(
      fixture,
      getQualificationPreview(fixture, 8)
    ).state;
    const current = published.rounds.at(-1)!;
    const drawn = current.games[0];
    const state = {
      ...published,
      rounds: published.rounds.map(round =>
        round.number === current.number
          ? {
              ...round,
              games: round.games.map((game, index) => ({
                ...game,
                result: index === 0 ? ("½-½" as const) : ("1-0" as const),
              })),
            }
          : round
      ),
    };
    store(state);
    const { result, unmount } = renderHook(() =>
      useDirectorState(state.tournamentId)
    );
    expect(result.current.allResultsIn).toBe(false);
    expect(result.current.canGenerateNext).toBe(false);
    act(() => {
      result.current.generateNextRound();
      result.current.completeTournament();
    });
    expect(result.current.state.currentRound).toBe(6);
    expect(result.current.state.status).toBe("in_progress");
    act(() => {
      const resolved = result.current.resolveTiebreak(
        drawn.id,
        drawn.blackId,
        "Private QA playoff"
      );
      expect(resolved.applied).toBe(true);
    });
    expect(result.current.canGenerateNext).toBe(true);
    expect(result.current.state.rounds.at(-1)!.games[0].result).toBe("½-½");
    expect(result.current.state.rounds.at(-1)!.games[0].advancingPlayerId).toBe(
      drawn.blackId
    );
    unmount();
    const reloaded = renderHook(() => useDirectorState(state.tournamentId));
    expect(reloaded.result.current.state.rounds.at(-1)!.games[0]).toMatchObject(
      {
        whiteId: drawn.whiteId,
        blackId: drawn.blackId,
        result: "½-½",
        advancingPlayerId: drawn.blackId,
      }
    );
  });
  it("board renumbering cannot swap knockout opponents", () => {
    const fixture = largeEventSwissFixture();
    const state = publishLargeEventBracket(
      fixture,
      getQualificationPreview(fixture, 8)
    ).state;
    store(state);
    const { result } = renderHook(() => useDirectorState(state.tournamentId));
    const games = state.rounds.at(-1)!.games;
    act(() => {
      result.current.swapBoards(games[0].id, games[1].id);
    });
    const swapped = result.current.state.rounds.at(-1)!.games;
    expect(swapped[0].board).toBe(games[1].board);
    expect(swapped[0].whiteId).toBe(games[0].whiteId);
    expect(swapped[0].blackId).toBe(games[0].blackId);
    expect(swapped[0].bracketSlot).toBe(games[0].bracketSlot);
  });
  it("finalizes only resolved games and adopts the canonical server podium", async () => {
    const fixture = largeEventSwissFixture(8);
    const state = publishLargeEventBracket(
      fixture,
      getQualificationPreview(fixture, 8)
    ).state;
    store(state);
    localStorage.setItem("otb-auth-token", "private-test-token");
    const { result } = renderHook(() => useDirectorState(state.tournamentId));
    await act(async () => {
      expect(
        await result.current.commitTournamentCompletion(result.current.state)
      ).toBe(false);
    });
    expect(endWrites).toHaveLength(0);
    for (let round = 6; round <= 8; round++) {
      const games = result.current.state.rounds.find(
        entry => entry.number === round
      )!.games;
      act(() => {
        games.forEach(game => result.current.enterResult(game.id, "1-0"));
      });
      if (round < 8)
        act(() => {
          result.current.generateNextRound();
        });
    }
    await act(async () => {
      expect(
        await result.current.commitTournamentCompletion(result.current.state)
      ).toBe(true);
    });
    expect(endWrites).toHaveLength(1);
    expect(result.current.state.status).toBe("completed");
    expect(result.current.state.officialResults!.status).toBe("resolved");
    expect(result.current.state.officialResults!.placements).toHaveLength(4);
    const request = vi
      .mocked(fetch)
      .mock.calls.find(
        ([url, options]) =>
          String(url).endsWith("/end") && options?.method === "POST"
      );
    expect(request?.[1]?.headers).toMatchObject({
      Authorization: "Bearer private-test-token",
    });
  });
  it.each([8, 64])(
    "keeps the published plan fixed through all %i-seed knockout stages and server saves",
    async cutoff => {
      const fixture = largeEventSwissFixture(cutoff);
      const state = publishLargeEventBracket(
        fixture,
        getQualificationPreview(fixture, cutoff)
      ).state;
      let canonical = state as unknown as PersistedTournament;
      vi.stubGlobal(
        "fetch",
        vi.fn(async (_url: string, options?: RequestInit) => {
          if (options?.method !== "PUT")
            return new Response("{}", { status: 404 });
          const payload = JSON.parse(String(options.body));
          canonical = preserveTournamentHistory(canonical, payload.state);
          writes.push(payload.state);
          return new Response(
            JSON.stringify({ state: canonical, revision: writes.length }),
            { status: 200 }
          );
        })
      );
      store(state);
      const { result } = renderHook(() => useDirectorState(state.tournamentId));
      const plannedTotal = state.totalRounds;
      while (result.current.state.currentRound < plannedTotal) {
        const games = result.current.state.rounds.at(-1)!.games;
        act(() =>
          games.forEach(game => {
            if (game.result === "*") result.current.enterResult(game.id, "1-0");
          })
        );
        act(() => {
          result.current.generateNextRound();
        });
        expect(result.current.state.totalRounds).toBe(plannedTotal);
        await act(async () => {
          expect(
            await result.current.flushStateToServer(result.current.state)
          ).toBe(true);
        });
        expect(canonical.currentRound).toBe(result.current.state.currentRound);
        expect(canonical.totalRounds).toBe(plannedTotal);
        expect(result.current.state.bracketPublication).toEqual(
          state.bracketPublication
        );
      }
      expect(
        result.current.state.rounds
          .at(-1)!
          .games.some(game => game.isThirdPlace)
      ).toBe(true);
    }
  );
  it("serializes state writes with the latest revision and preserves authenticated headers", async () => {
    const state = largeEventSwissFixture();
    store(state);
    localStorage.setItem("otb-auth-token", "private-test-token");
    const { result } = renderHook(() => useDirectorState(state.tournamentId));
    await act(async () => {
      await Promise.all([
        result.current.flushStateToServer(state),
        result.current.flushStateToServer(state),
      ]);
    });
    const requests = vi
      .mocked(fetch)
      .mock.calls.filter(([, options]) => options?.method === "PUT");
    expect(JSON.parse(String(requests[1][1]!.body)).baseRevision).toBe(1);
    expect(requests[0][1]!.headers).toMatchObject({
      Authorization: "Bearer private-test-token",
    });
  });
});
