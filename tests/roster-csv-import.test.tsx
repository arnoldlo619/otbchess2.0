// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const boundary = vi.hoisted(() => ({ lookup: vi.fn(), fetch: vi.fn() }));

vi.mock("@/lib/playerLookup", async (importOriginal) => ({
  ...await importOriginal<typeof import("../client/src/lib/playerLookup")>(),
  lookupChessCom: boundary.lookup,
}));

import { AddPlayerModal } from "../client/src/components/AddPlayerModal";
import { ThemeProvider } from "../client/src/contexts/ThemeContext";
import { createChessComTournamentPlayer, type ChessComLookupResult } from "../client/src/lib/playerLookup";

const profile: ChessComLookupResult = {
  name: "Actual Profile Name", username: "Hikaru", elo: 1777,
  rapid: 2240, blitz: 2460, bullet: 2510, daily: 1900,
  country: "US", title: "GM", avatar: "https://example.test/profile.png",
};
const IMPORT_ACTION = /^(?:Import|Add|Update) \d/i;

function button(name: string | RegExp) {
  return screen.getByRole<HTMLButtonElement>("button", { name });
}

function expectCalledOnce(mock: ReturnType<typeof vi.fn>, ...args: unknown[]) {
  expect(mock).toHaveBeenCalledTimes(1);
  expect(mock).toHaveBeenCalledWith(...args);
}

function pasteArea() {
  return screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Paste CSV data" });
}

function paste(csv: string) {
  fireEvent.change(pasteArea(), { target: { value: csv } });
}

function preview() {
  return screen.getByRole("table", { name: "Imported player review" });
}

function dataRows() {
  return within(preview()).getAllByRole("row").slice(1);
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => { resolve = res; });
  return { promise, resolve };
}

function renderImporter(options: Partial<ComponentProps<typeof AddPlayerModal>> = {}) {
  const onAdd = vi.fn();
  const onBulkUpsert = vi.fn();
  const onClose = vi.fn();
  const user = userEvent.setup();
  render(
    <ThemeProvider defaultTheme="light">
      <AddPlayerModal open existingPlayers={[]} onAdd={onAdd} onBulkUpsert={onBulkUpsert} onClose={onClose} {...options} />
    </ThemeProvider>,
  );
  fireEvent.click(button("Import CSV"));
  return { onAdd, onBulkUpsert, onClose, user };
}

beforeEach(() => {
  vi.clearAllMocks();
  boundary.lookup.mockReset().mockResolvedValue(profile);
  boundary.fetch.mockReset().mockRejectedValue(new Error("Unexpected network request in CSV regression test"));
  vi.stubGlobal("fetch", boundary.fetch);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("AddPlayerModal CSV roster import", () => {
  it("previews name,username CSV without lookup or callbacks until explicit import, not Enter", async () => {
    const { user, onAdd, onBulkUpsert } = renderImporter();
    paste("name,username\nCSV Display Name,hikaru");
    expect(dataRows()).toHaveLength(1);
    expect(preview().textContent).toContain("CSV Display Name");
    expect(preview().textContent).toContain("hikaru");
    expect(boundary.lookup).not.toHaveBeenCalled();
    await user.click(pasteArea());
    await user.keyboard("{Enter}");
    const form = pasteArea().closest("form");
    if (form) fireEvent.submit(form);
    expect(onAdd).not.toHaveBeenCalled();
    expect(onBulkUpsert).not.toHaveBeenCalled();
    expect(boundary.lookup).not.toHaveBeenCalled();
    expect(button(IMPORT_ACTION).type).toBe("button");
    await user.click(button(IMPORT_ACTION));
    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1));
    expectCalledOnce(boundary.lookup, "hikaru");
    expect(onBulkUpsert).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["rapid", 2240],
    ["blitz", 2460],
  ] as const)("uses canonical %s rating and profile metadata while preserving the CSV name", async (ratingType, elo) => {
    const { onAdd, onBulkUpsert } = renderImporter({ ratingType });
    paste("name,username\nTournament Display Name,hikaru");
    fireEvent.click(button(IMPORT_ACTION));
    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1));
    const player = onAdd.mock.calls[0][0];
    expect(vi.isMockFunction(createChessComTournamentPlayer)).toBe(false);
    expect(player).toEqual({
      ...createChessComTournamentPlayer(profile, ratingType),
      id: player.id, name: "Tournament Display Name",
    });
    expect(player.id).toEqual(expect.any(String));
    expect(player).toMatchObject({
      username: "Hikaru", elo, rapidElo: 2240, blitzElo: 2460,
      platform: "chesscom", country: "US", title: "GM", avatarUrl: profile.avatar,
      wins: 0, draws: 0, losses: 0, points: 0, buchholz: 0, colorHistory: [],
    });
    expectCalledOnce(onBulkUpsert, { toAdd: [player], toUpdate: [] });
    expect(boundary.fetch).not.toHaveBeenCalled();
  });

  it("matches existing usernames case-insensitively and changes only name when ELO is omitted", async () => {
    const { onAdd, onBulkUpsert } = renderImporter({
      existingPlayers: [{ id: "existing-id", username: "HiKaRu", name: "Old Name", elo: 1834 }],
    });
    paste("name,username\nNew Club Name,HIKARU");
    expect(preview().textContent).toContain("UPDATE");
    fireEvent.click(button(IMPORT_ACTION));
    await waitFor(() => expectCalledOnce(onBulkUpsert, {
      toAdd: [], toUpdate: [{ id: "existing-id", patch: { name: "New Club Name" } }],
    }));
    expect(onAdd).not.toHaveBeenCalled();
    expect(boundary.lookup).not.toHaveBeenCalled();
    expect(boundary.fetch).not.toHaveBeenCalled();
  });

  it("accepts explicit whole-number ELO including both limits without any lookup", async () => {
    const { onAdd, onBulkUpsert } = renderImporter();
    paste("name,username,elo\nLower,lower,100\nMiddle,middle,1512\nUpper,upper,3500");
    expect(dataRows()).toHaveLength(3);
    expect(boundary.lookup).not.toHaveBeenCalled();
    fireEvent.click(button(IMPORT_ACTION));
    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(3));
    expect(onAdd.mock.calls.map(([player]) => [player.name, player.username, player.elo])).toEqual([
      ["Lower", "lower", 100], ["Middle", "middle", 1512], ["Upper", "upper", 3500],
    ]);
    expect(onBulkUpsert).toHaveBeenCalledTimes(1);
    expect(onBulkUpsert.mock.calls[0][0].toUpdate).toEqual([]);
    expect(boundary.lookup).not.toHaveBeenCalled();
    expect(boundary.fetch).not.toHaveBeenCalled();
  });

  it("rejects out-of-range, trailing-text, decimal and non-number explicit ELO rather than looking it up", () => {
    const { onAdd, onBulkUpsert } = renderImporter();
    const invalid = ["99", "3501", "1500oops", "1500.5", "NaN", "Infinity", "1e3", "-100"];
    paste(["name,username,elo", ...invalid.map((elo, index) => `Invalid ${index},invalid${index},${elo}`)].join("\n"));
    expect(dataRows()).toHaveLength(invalid.length);
    for (const row of dataRows()) {
      expect(row.textContent).toMatch(/elo|rating|integer|whole|range/i);
      expect(row.textContent).not.toMatch(/\bNEW\b|\bUPDATE\b/);
    }
    const action = screen.queryByRole<HTMLButtonElement>("button", { name: IMPORT_ACTION });
    if (action) {
      expect(action.disabled).toBe(true);
      fireEvent.click(action);
    }
    expect(onAdd).not.toHaveBeenCalled();
    expect(onBulkUpsert).not.toHaveBeenCalled();
    expect(boundary.lookup).not.toHaveBeenCalled();
    expect(boundary.fetch).not.toHaveBeenCalled();
  });

  it("skips duplicate case-insensitive usernames within the CSV", async () => {
    const { onAdd, onBulkUpsert } = renderImporter();
    paste("name,username,elo\nFirst,PlayerOne,1500\nDuplicate,PLAYERONE,1900");
    expect(dataRows()).toHaveLength(2);
    expect(dataRows()[1].textContent).toMatch(/duplicate/i);
    fireEvent.click(button(IMPORT_ACTION));
    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1));
    expect(onAdd.mock.calls[0][0]).toMatchObject({ name: "First", elo: 1500 });
    expect(onBulkUpsert.mock.calls[0][0].toAdd).toHaveLength(1);
    expect(pasteArea().value).not.toContain("First,");
    expect(boundary.lookup).not.toHaveBeenCalled();
  });

  it("parses quoted commas and escaped quotes without splitting the player's name", async () => {
    const { onAdd } = renderImporter();
    paste('name,username,elo\n"Doe, ""Jane""",janedoe,1666');
    expect(dataRows()).toHaveLength(1);
    expect(preview().textContent).toContain('Doe, "Jane"');
    fireEvent.click(button(IMPORT_ACTION));
    await waitFor(() => expectCalledOnce(onAdd, expect.objectContaining({
      name: 'Doe, "Jane"', username: "janedoe", elo: 1666,
    })));
    expect(boundary.lookup).not.toHaveBeenCalled();
  });

  it("accepts tab-separated data with reordered headers and blank lines", async () => {
    const { onAdd } = renderImporter();
    paste("username\telo\tname\r\n\r\nreordered\t1725\tReordered Player\r\n");
    expect(dataRows()).toHaveLength(1);
    fireEvent.click(button(IMPORT_ACTION));
    await waitFor(() => expectCalledOnce(onAdd, expect.objectContaining({
      name: "Reordered Player", username: "reordered", elo: 1725,
    })));
    expect(boundary.lookup).not.toHaveBeenCalled();
  });

  it("reads an uploaded CSV through FileReader and waits for explicit import", async () => {
    const { user, onAdd, onBulkUpsert } = renderImporter();
    const csv = 'name,username,elo\n"Uploaded, Player",uploaded,1800';
    const file = new File([csv], "roster.csv", { type: "text/csv" });
    await user.upload(screen.getByLabelText("Upload CSV file"), file);
    await waitFor(() => expect(pasteArea().value).toBe(csv));
    expect(preview().textContent).toContain("Uploaded, Player");
    expect(onAdd).not.toHaveBeenCalled();
    expect(onBulkUpsert).not.toHaveBeenCalled();
    expect(boundary.lookup).not.toHaveBeenCalled();
    await user.click(button(IMPORT_ACTION));
    await waitFor(() => expectCalledOnce(onAdd, expect.objectContaining({
      name: "Uploaded, Player", username: "uploaded", elo: 1800,
    })));
  });

  it("keeps failed lookups retryable but removes successes from both paste and preview so retry cannot repeat them", async () => {
    boundary.lookup.mockImplementation(async (username: string) => {
      if (username === "retry") throw new Error("Profile service unavailable; retry this player");
      return { ...profile, username };
    });
    const { onAdd, onBulkUpsert } = renderImporter();
    paste('name,username\nImported Once,once\n"Retry, Player",retry');
    fireEvent.click(button(IMPORT_ACTION));
    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(preview().textContent).toMatch(/Profile service unavailable/i));
    expect(onAdd.mock.calls[0][0]).toMatchObject({ name: "Imported Once", username: "once" });
    expect(dataRows()).toHaveLength(1);
    expect(preview().textContent).toContain("Retry, Player");
    expect(preview().textContent).not.toContain("Imported Once");
    expect(pasteArea().value).not.toContain("Imported Once");
    expect(pasteArea().value).not.toMatch(/(?:,|\t)once(?:,|\r?\n|$)/);
    expect(pasteArea().value).toContain("retry");
    expect(boundary.lookup.mock.calls.filter(([username]) => username === "once")).toHaveLength(1);

    boundary.lookup.mockResolvedValue({ ...profile, username: "retry" });
    fireEvent.click(button(IMPORT_ACTION));
    await waitFor(() => expect(onAdd).toHaveBeenCalledTimes(2));
    expect(onAdd.mock.calls[1][0]).toMatchObject({ name: "Retry, Player", username: "retry" });
    expect(boundary.lookup.mock.calls.map(([username]) => username)).toEqual(["once", "retry", "retry"]);
    expect(onBulkUpsert).toHaveBeenCalledTimes(2);
    expect(onBulkUpsert.mock.calls.map(([payload]) => payload.toAdd.map((player: { username: string }) => player.username))).toEqual([["once"], ["retry"]]);
    await waitFor(() => expect(pasteArea().value.trim()).toBe(""));
    expect(screen.queryByRole("table", { name: "Imported player review" })).toBeNull();
  });

  it("guards repeated same-turn import clicks before the busy render", async () => {
    const pending = deferred<ChessComLookupResult>();
    boundary.lookup.mockReturnValue(pending.promise);
    const { onAdd, onBulkUpsert } = renderImporter();
    paste("name,username\nOne Player,hikaru");
    const action = button(IMPORT_ACTION);
    act(() => { action.click(); action.click(); });
    expectCalledOnce(boundary.lookup, "hikaru");
    expect(onAdd).not.toHaveBeenCalled();
    await act(async () => pending.resolve(profile));
    expect(onAdd).toHaveBeenCalledTimes(1);
    expect(onBulkUpsert).toHaveBeenCalledTimes(1);
    expect(pasteArea().value.trim()).toBe("");
    expect(screen.queryByRole("table", { name: "Imported player review" })).toBeNull();
  });

  it("locks text, upload, Clear, modal Close, Escape and mode navigation while lookup is busy", async () => {
    const pending = deferred<ChessComLookupResult>();
    boundary.lookup.mockReturnValue(pending.promise);
    const { user, onAdd, onClose } = renderImporter();
    const csv = "name,username\nBusy Player,hikaru";
    paste(csv);
    fireEvent.click(button(IMPORT_ACTION));
    expect(pasteArea().disabled || pasteArea().readOnly).toBe(true);
    expect((screen.getByLabelText("Upload CSV file") as HTMLInputElement).disabled).toBe(true);
    const clear = button("Clear");
    const close = button(/^Close$/);
    const headerClose = button("Close player import");
    expect(clear.disabled).toBe(true);
    expect(close.disabled).toBe(true);
    expect(headerClose.disabled).toBe(true);
    for (const name of ["chess.com", "Lichess", "Manual", "Import CSV"]) {
      const mode = button(name);
      expect(mode.disabled).toBe(true);
      fireEvent.click(mode);
    }
    await user.click(pasteArea());
    await user.keyboard("Changed{Escape}");
    fireEvent.click(clear);
    fireEvent.click(close);
    fireEvent.click(headerClose);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(pasteArea().value).toBe(csv);
    expect(onClose).not.toHaveBeenCalled();
    expect(onAdd).not.toHaveBeenCalled();
    expect(boundary.lookup).toHaveBeenCalledTimes(1);
    await act(async () => pending.resolve(profile));
    expect(onAdd).toHaveBeenCalledTimes(1);
    const done = button(/^Done \(1 processed\)$/);
    expect(done.disabled).toBe(false);
    await user.click(done);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
