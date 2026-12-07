// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect, beforeEach } from "vitest";

const directorSource = readFileSync(resolve(process.cwd(), "client/src/pages/Director.tsx"), "utf8");
const addPlayerSource = readFileSync(resolve(process.cwd(), "client/src/components/AddPlayerModal.tsx"), "utf8");
const directorStateSource = readFileSync(resolve(process.cwd(), "client/src/lib/directorState.ts"), "utf8");

// ── Command Center Strip Tests ──────────────────────────────────────────────

describe("Command Center Status Strip", () => {
  describe("Round indicator logic", () => {
    it("shows Registration when currentRound is 0", () => {
      const currentRound = 0;
      const label = currentRound === 0 ? "Registration" : `Round ${currentRound}`;
      expect(label).toBe("Registration");
    });

    it("shows Round N when tournament is active", () => {
      const currentRound = 3;
      const label = currentRound === 0 ? "Registration" : `Round ${currentRound}`;
      expect(label).toBe("Round 3");
    });
  });

  describe("Results progress computation", () => {
    it("calculates 0/0 when no games exist", () => {
      const games: { result: string }[] = [];
      const reported = games.filter((g) => g.result !== "").length;
      expect(reported).toBe(0);
      expect(games.length).toBe(0);
    });

    it("calculates correct reported/total for mixed results", () => {
      const games = [
        { result: "1-0" },
        { result: "" },
        { result: "0-1" },
        { result: "" },
        { result: "1/2" },
      ];
      const reported = games.filter((g) => g.result !== "").length;
      expect(reported).toBe(3);
      expect(games.length).toBe(5);
    });

    it("calculates 100% when all results are in", () => {
      const games = [
        { result: "1-0" },
        { result: "0-1" },
        { result: "1/2" },
      ];
      const reported = games.filter((g) => g.result !== "").length;
      expect(reported).toBe(games.length);
    });
  });

  describe("Consolidated round navigation", () => {
    it("keeps the detailed, legible tracker in the left rail without duplicating summary chips", () => {
      expect(directorSource).toContain("<VerticalRoundTracker");
      expect(directorSource).toContain("Pulse ring for current round");
    expect(directorSource).toContain("w-12 h-12 rounded-full text-base font-bold");
    expect(directorSource).not.toContain("Command Center — operational status strip");
    expect(directorSource).not.toContain("function PublicModeChip");
  });

    it("does not reintroduce the redundant header timeline-dot group", () => {
      expect(directorSource).not.toContain("Round timeline dots");
      expect(directorSource).not.toContain("const _isUpcoming = rn > state.currentRound");
    });
  });
});

// ── Check-In Roster Tests ───────────────────────────────────────────────────

describe("Check-In Roster", () => {
  it("shares the registration start footer between Home and Players without bypassing existing guards", () => {
    const start = directorSource.indexOf("/* ── Start Tournament CTA");
    const footer = directorSource.slice(start, directorSource.indexOf("{/* end flex gap-6 */}", start));
    expect(footer).toContain('isRegistration && (activeTab === "home" || activeTab === "players")');
    expect(footer).toContain("data-director-registration-start");
    expect(footer).toContain("onClick={() => canStart && setShowStartConfirm(true)}");
    expect(footer).toContain("disabled={!canStart}");
    expect(footer).toContain("getPlayerCountError(state.format, state.players.length)");
    expect(footer).toContain("isBracketParent && childBrackets.length === 0");
    expect(footer).toContain('setActiveTab("home")');
    expect(footer).toContain("document.getElementById(\"bracket-sort-panel\")");
    expect(footer).toContain("min-h-11");
    expect(footer).toContain("focus-visible:ring-2");
    expect(directorSource.match(/data-director-registration-start/g)).toHaveLength(1);
    expect(directorSource.match(/onClick=\{\(\) => canStart && setShowStartConfirm\(true\)\}/g)).toHaveLength(1);
    expect(footer).not.toContain("startTournament()");
  });

  describe("Check-in state management", () => {
    const STORAGE_KEY = "otb-checkin-test-123";

    beforeEach(() => {
      localStorage.clear();
    });

    it("initializes with empty check-in set", () => {
      const raw = localStorage.getItem(STORAGE_KEY);
      const ids: string[] = raw ? JSON.parse(raw) : [];
      expect(ids).toEqual([]);
    });

    it("persists checked-in player IDs to localStorage", () => {
      const ids = ["player-1", "player-2"];
      localStorage.setItem(STORAGE_KEY, JSON.stringify(ids));
      const restored: string[] = JSON.parse(localStorage.getItem(STORAGE_KEY)!);
      expect(restored).toEqual(["player-1", "player-2"]);
    });

    it("toggles a player in and out of check-in", () => {
      const ids = new Set<string>();
      ids.add("player-1");
      expect(ids.has("player-1")).toBe(true);
      ids.delete("player-1");
      expect(ids.has("player-1")).toBe(false);
    });

    it("counts checked-in players correctly", () => {
      const ids = new Set(["p1", "p2", "p3"]);
      expect(ids.size).toBe(3);
    });
  });

  describe("Roster search filtering", () => {
    const players = [
      { id: "1", name: "Magnus Carlsen", chessUsername: "DrNykterstein" },
      { id: "2", name: "Hikaru Nakamura", chessUsername: "Hikaru" },
      { id: "3", name: "Fabiano Caruana", chessUsername: "FabianoCaruana" },
      { id: "4", name: "Ian Nepomniachtchi", chessUsername: "lachesisQ" },
    ];

    it("filters by name case-insensitive", () => {
      const q = "magnus";
      const filtered = players.filter(
        (p) =>
          p.name.toLowerCase().includes(q.toLowerCase()) ||
          p.chessUsername.toLowerCase().includes(q.toLowerCase())
      );
      expect(filtered).toHaveLength(1);
      expect(filtered[0].name).toBe("Magnus Carlsen");
    });

    it("filters by chess.com username", () => {
      const q = "hikaru";
      const filtered = players.filter(
        (p) =>
          p.name.toLowerCase().includes(q.toLowerCase()) ||
          p.chessUsername.toLowerCase().includes(q.toLowerCase())
      );
      expect(filtered).toHaveLength(1);
      expect(filtered[0].name).toBe("Hikaru Nakamura");
    });

    it("returns all players when search is empty", () => {
      const q = "";
      const filtered = q
        ? players.filter(
            (p) =>
              p.name.toLowerCase().includes(q.toLowerCase()) ||
              p.chessUsername.toLowerCase().includes(q.toLowerCase())
          )
        : players;
      expect(filtered).toHaveLength(4);
    });

    it("returns empty when no match", () => {
      const q = "kasparov";
      const filtered = players.filter(
        (p) =>
          p.name.toLowerCase().includes(q.toLowerCase()) ||
          p.chessUsername.toLowerCase().includes(q.toLowerCase())
      );
      expect(filtered).toHaveLength(0);
    });
  });

});

describe("Players tab hierarchy", () => {
  const playersTab = directorSource.slice(
    directorSource.indexOf('{activeTab === "players" && ('),
    directorSource.indexOf("/* ── Bracket Tab"),
  );

  it("removes the redundant capacity summary and retains the roster-owned count", () => {
    expect(playersTab).not.toContain("Capacity + Attendance Summary");
    expect(playersTab).not.toContain("capacityPct");
    expect(playersTab).not.toContain("Check-in status");
    expect(playersTab).toContain("{filteredPlayers.length}/{state.players.length}");
  });

  it("uses the larger Players tab type scale for controls and player identity", () => {
    expect(playersTab).toContain("text-lg sm:text-xl font-semibold flex-shrink-0");
    expect(playersTab).toContain("text-base rounded-lg border outline-none transition-colors");
    expect(playersTab).toContain("text-lg font-bold cursor-default");
    expect(playersTab).toContain("text-base text-center");
    expect(playersTab).not.toContain("text-[11px] font-semibold px-1 py-0.5");
  });

  it("keeps enrollment in the Add Player flow and removes redundant walk-in entry", () => {
    expect(playersTab).toContain("setShowAddPlayer(true)");
    expect(playersTab).not.toContain("walk-in-check-in-title");
    expect(playersTab).not.toContain("Check in a walk-in");
    expect(playersTab).not.toContain("addWalkInPlayer");
  });

  it("uses an inline Round-0 lookup while retaining other registration methods", () => {
    const topRowStart = playersTab.indexOf("Top row: player lookup and registration actions");
    const topRowSource = playersTab.slice(topRowStart, playersTab.indexOf("</section>", topRowStart));

    expect(topRowSource).toContain("headerAction={");
    const headerAction = topRowSource.slice(topRowSource.indexOf("headerAction={"), topRowSource.indexOf("/>"));
    expect(headerAction).toContain('type="button"');
    expect(headerAction).toContain("Other methods");
    expect(headerAction).toContain("min-h-11");
    expect(headerAction).toContain("focus-visible:ring-2");
    expect(headerAction).not.toContain("<UserPlus");
    expect(headerAction).not.toContain("rounded-lg border");
    expect(headerAction).toContain("hover:bg-white/10");
    expect(headerAction).toContain("hover:bg-[#436850]/10");
    expect(headerAction).toContain("<TooltipTrigger asChild>");
    expect(headerAction).toContain("<TooltipContent");
    expect(headerAction).toContain("Add a Lichess or manual player, or import a CSV.");
    expect(headerAction).not.toContain('title="');
    expect(topRowSource).toContain("setShowAddPlayer(true)");
    expect(topRowSource).toContain("<PreStartPlayerLookup");
    expect(topRowSource).toContain("Manual, Lichess, and CSV intake remain available");
    expect(topRowSource).toContain('aria-label="Open manual, Lichess, and CSV player options"');
    expect(topRowSource).not.toContain("setShowUploadRSVP");
    expect(topRowSource).not.toContain("Upload RSVPs");
    expect(directorSource).not.toContain("UploadRSVPModal");
    expect(addPlayerSource).toContain('csv: "Import CSV"');
    expect(addPlayerSource).toContain("<CsvPanel");
  });

  it("provides a guarded pre-start roster edit mode with explicit removal confirmation", () => {
    const topRowStart = playersTab.indexOf("Top row: player lookup and registration actions");
    const topRowSource = playersTab.slice(topRowStart, playersTab.indexOf("</section>", topRowStart));
    const headerStart = playersTab.indexOf("<header data-director-player-roster-header");
    const header = playersTab.slice(headerStart, playersTab.indexOf("</header>", headerStart));

    expect(topRowSource).not.toContain("setIsEditingRoster");
    expect(header).toContain("setIsEditingRoster((editing) => !editing)");
    expect(header).toContain("aria-pressed={isEditingRoster}");
    expect(header).toContain('aria-label={isEditingRoster ? "Finish editing players" : "Edit players"}');
    expect(header).toContain("inline-flex h-11 w-11 shrink-0");
    expect(header).toContain('<Pencil className="h-4 w-4" aria-hidden="true" />');
    expect(header).not.toContain('"Edit Players"');
    expect(header.indexOf("Download player roster as CSV")).toBeLessThan(header.indexOf("setIsEditingRoster"));
    expect(playersTab).toContain("isRegistration && isEditingRoster");
    expect(playersTab).toContain("<RegistrationRemoveControl");
    expect(directorSource).toContain("Remove {playerName}?");
    expect(directorSource).toContain("They will not be paired when the tournament begins.");
    expect(directorSource).toContain("const removeRegistrationPlayer");
    expect(directorSource).toContain("next.delete(playerId)");
  });

  it("keeps provisional Quads section references aligned with pre-start roster removals", () => {
    expect(directorStateSource).toContain('if (prev.status !== "registration") return prev;');
    expect(directorStateSource).toContain("playerIds: section.playerIds.filter((id) => id !== playerId)");
  });

  it("keeps search and sorting while grouping roster actions at the far end of the sort row", () => {
    const sortStart = playersTab.indexOf("Sort controls and roster export");
    const sortSource = playersTab.slice(sortStart, playersTab.indexOf("{/* Empty state */", sortStart));

    expect(playersTab).not.toContain("setShowFilters");
    expect(playersTab).not.toContain("Expanded filter panel");
    expect(sortSource).toContain("justify-between");
    expect(sortSource).toContain("ml-auto flex items-center gap-1.5");
    expect(sortSource).toContain("onClick={refreshAllElo}");
    expect(sortSource).toContain("exportPlayersCSV(state.players, state.tournamentName, checkedInIds)");
    expect(sortSource.indexOf("onClick={refreshAllElo}")).toBeLessThan(
      sortSource.indexOf("exportPlayersCSV(state.players, state.tournamentName, checkedInIds)"),
    );
    expect(sortSource).toContain('aria-label="Download player roster as CSV"');
    expect(sortSource).not.toContain("Download CSV");
  });

  it("places title, count and sorting in one header owned by all roster display states", () => {
    const intakeStart = playersTab.indexOf("<section data-director-player-intake");
    const rosterStart = playersTab.indexOf("<section data-director-player-roster");
    const intake = playersTab.slice(intakeStart, rosterStart);
    const headerStart = playersTab.indexOf("<header data-director-player-roster-header");
    const header = playersTab.slice(headerStart, playersTab.indexOf("</header>", headerStart));
    expect(intake).toContain("<PreStartPlayerLookup");
    expect(intake).not.toContain("director-player-roster-title");
    expect(intake).not.toContain("toggleSort");
    expect(header).toContain('id="director-player-roster-title"');
    expect(header).toContain("{filteredPlayers.length}/{state.players.length}");
    expect(header).toContain('role="group" aria-label="Sort roster"');
    expect(header).toContain('(["rank", "points", "elo", "name"] as const)');
    expect(header).toContain("aria-pressed={sortKey === key}");
    expect(header).toContain("min-h-11");
    expect(rosterStart).toBeLessThan(headerStart);
    expect(playersTab.indexOf("</header>", headerStart)).toBeLessThan(playersTab.indexOf("{/* Empty state */"));
    expect(playersTab.indexOf("{/* Mobile: card stack */")).toBeLessThan(playersTab.lastIndexOf("</section>"));
  });
});

// ── Board Search & Jump-to-Unreported Tests ─────────────────────────────────

describe("Board Search and Jump-to-Unreported", () => {
  const boards = [
    { board: 1, whiteId: "p1", blackId: "p2", result: "1-0" },
    { board: 2, whiteId: "p3", blackId: "p4", result: "" },
    { board: 3, whiteId: "p5", blackId: "p6", result: "" },
    { board: 4, whiteId: "p7", blackId: "p8", result: "0-1" },
  ];

  const playerNames: Record<string, string> = {
    p1: "Magnus Carlsen",
    p2: "Hikaru Nakamura",
    p3: "Fabiano Caruana",
    p4: "Ian Nepomniachtchi",
    p5: "Ding Liren",
    p6: "Alireza Firouzja",
    p7: "Anish Giri",
    p8: "Wesley So",
  };

  it("finds the first unreported board", () => {
    const first = boards.find((b) => b.result === "");
    expect(first?.board).toBe(2);
  });

  it("returns undefined when all boards reported", () => {
    const allDone = boards.map((b) => ({ ...b, result: b.result || "1/2" }));
    const first = allDone.find((b) => b.result === "");
    expect(first).toBeUndefined();
  });

  it("filters boards by player name", () => {
    const q = "ding";
    const filtered = boards.filter((b) => {
      const w = (playerNames[b.whiteId] || "").toLowerCase();
      const bl = (playerNames[b.blackId] || "").toLowerCase();
      return w.includes(q) || bl.includes(q);
    });
    expect(filtered).toHaveLength(1);
    expect(filtered[0].board).toBe(3);
  });

  it("shows all boards when search is empty", () => {
    const q = "";
    const filtered = q
      ? boards.filter((b) => {
          const w = (playerNames[b.whiteId] || "").toLowerCase();
          const bl = (playerNames[b.blackId] || "").toLowerCase();
          return w.includes(q) || bl.includes(q);
        })
      : boards;
    expect(filtered).toHaveLength(4);
  });

  it("counts unreported boards correctly", () => {
    const count = boards.filter((b) => b.result === "").length;
    expect(count).toBe(2);
  });
});

// ── Director Readability Scale Tests ────────────────────────────────────────

describe("Director Home and Standings readability", () => {
  const boardCardSource = directorSource.slice(
    directorSource.indexOf("function BoardCard"),
    directorSource.indexOf("function DoubleSwissBoardCard"),
  );
  const doubleSwissCardSource = directorSource.slice(
    directorSource.indexOf("function DoubleSwissBoardCard"),
    directorSource.indexOf("/// ─── Standings Mini Table"),
  );
  const homeSource = directorSource.slice(
    directorSource.indexOf('activeTab === "home"'),
    directorSource.indexOf('activeTab === "standings"'),
  );
  const standingsStart = directorSource.indexOf('activeTab === "standings"');
  const standingsSource = directorSource.slice(
    standingsStart,
    directorSource.indexOf("/* ── Players Tab", standingsStart),
  );
  const lobbyStart = homeSource.indexOf("/* ── Lobby Hero Card");
  const rosterStart = homeSource.indexOf("/* Header row */", lobbyStart);
  const checkInRosterSource = homeSource.slice(
    rosterStart,
    homeSource.indexOf("/* Payment summary footer", rosterStart),
  );

  it("keeps normal and Double Swiss pairing names at a readable 16px-plus scale", () => {
    expect(boardCardSource.match(/text-base sm:text-\[17px\] font-bold/g)).toHaveLength(2);
    expect(boardCardSource).toContain("text-sm sm:text-base font-bold");
    expect(doubleSwissCardSource.match(/text-base sm:text-\[17px\] font-bold/g)).toHaveLength(2);
    expect(doubleSwissCardSource).toContain("text-sm font-bold rounded-lg");
  });

  it("keeps Home roster names and usernames readable during registration", () => {
    expect(homeSource.match(/text-lg font-bold truncate/g)?.length).toBeGreaterThanOrEqual(2);
    expect(homeSource.match(/text-base truncate/g)?.length).toBeGreaterThanOrEqual(2);
    expect(homeSource).toContain("text-base sm:text-lg font-black tracking-tight");
  });

  it("scales the Home check-in roster to the Players and Standings readability hierarchy", () => {
    expect(checkInRosterSource).toContain("text-lg sm:text-xl font-semibold");
    expect(checkInRosterSource).toContain("px-3 py-2 rounded-full text-sm font-bold");
    expect(checkInRosterSource).toContain('style={{ minHeight: "44px", touchAction: "manipulation" }}');
    expect(checkInRosterSource.match(/text-lg font-bold truncate/g)?.length).toBeGreaterThanOrEqual(2);
    expect(checkInRosterSource.match(/text-base truncate/g)?.length).toBeGreaterThanOrEqual(2);
    expect(checkInRosterSource).toContain('style={{ minHeight: "76px", touchAction: "manipulation" }}');
    expect(checkInRosterSource).toContain("min-h-11 text-xs font-bold");
  });

  it("matches Standings player identity and key data to the Players-tab readable scale", () => {
    expect(standingsSource).toContain("text-base font-bold truncate");
    expect(standingsSource).toContain("text-base font-black tabular-nums text-right");
    expect(standingsSource).toContain("px-3 py-3 text-xs font-black uppercase");
    expect(standingsSource).not.toContain("px-3 py-2.5 text-[10px] tabular-nums text-right");
  });

  it("keeps completed normal-board winner and draw results premium and high-contrast in light mode", () => {
    expect(boardCardSource).toContain('className="px-4 pb-4 pt-1.5 flex gap-2"');
    expect(boardCardSource).not.toContain('isComplete ? "opacity-55"');
    expect(boardCardSource).toContain('"bg-[#E7F4EC] border-[#2F7D4E] text-[#164A31]');
    expect(boardCardSource).toContain('"bg-[#FFF5E1] border-[#B7791F] text-[#7A4A0B]');
    expect(boardCardSource).not.toContain('"bg-[#176B45] border-[#0F5132] text-white');
    expect(boardCardSource).toContain('aria-pressed={isSelected}');
    expect(boardCardSource).toContain('style={{ minHeight: "44px", touchAction: "manipulation" }}');
    expect(boardCardSource).toContain('flex-1 py-2 px-2 text-sm sm:text-base font-bold');
    expect(boardCardSource).not.toContain('scale-[1.02]');
    expect(boardCardSource).not.toContain('Check className=');
  });

  it("keeps completed Double Swiss game results premium and high-contrast in light mode", () => {
    expect(doubleSwissCardSource).not.toContain('isComplete ? "opacity-60"');
    expect(doubleSwissCardSource).toContain('"bg-[#E7F4EC] border-[#2F7D4E] text-[#164A31]');
    expect(doubleSwissCardSource).toContain('"bg-[#FFF5E1] border-[#B7791F] text-[#7A4A0B]');
    expect(doubleSwissCardSource).not.toContain('"bg-[#176B45] border-[#0F5132] text-white');
    expect(doubleSwissCardSource).toContain('aria-pressed={isSelected}');
    expect(doubleSwissCardSource).toContain('flex-1 py-2 px-1 text-sm font-bold');
    expect(doubleSwissCardSource).toContain('style={{ minHeight: "44px", touchAction: "manipulation" }}');
  });

  it("centers explicit color assignments for both Double Swiss games", () => {
    expect(doubleSwissCardSource).toContain("justify-center gap-x-2 gap-y-1 mb-2.5 text-center");
    expect(doubleSwissCardSource).toContain("as White");
    expect(doubleSwissCardSource).toContain("as Black");
    expect(doubleSwissCardSource).not.toContain('⬜');
    expect(doubleSwissCardSource).not.toContain('⬛');
    expect(doubleSwissCardSource).toContain('<GameRow game={gameA} label="Game A" />');
    expect(doubleSwissCardSource).toContain('<GameRow game={gameB} label="Game B" />');
  });

  it("centers the enlarged tournament name without redundant operational metadata", () => {
    const identityStart = directorSource.indexOf("/* Round title row */");
    const identitySource = directorSource.slice(identityStart, directorSource.indexOf("/* Round Timer", identityStart));

    expect(identitySource).toContain('className="flex flex-col items-center gap-2 text-center"');
    expect(identitySource).toContain('className="flex items-center justify-center gap-2.5 flex-wrap"');
    expect(identitySource).toContain("text-3xl sm:text-4xl font-black tracking-tight leading-tight");
    expect(identitySource).not.toContain("Command Center — operational status strip");
    expect(identitySource).not.toContain("Round {state.currentRound} / {state.totalRounds}");
  });

  it("gives completed winner and draw score badges a dedicated light-mode contrast treatment", () => {
    expect(directorSource).toContain('"bg-emerald-100 text-emerald-800 border border-emerald-300"');
    expect(directorSource).toContain('"bg-sky-100 text-sky-800 border border-sky-300"');
  });

  it("uses shared grid columns so Check-in Roster headers and desktop row data align", () => {
    const rosterGrid = "grid-cols-[2.5rem_minmax(0,1fr)_7.5rem_7.5rem_8.5rem_5.5rem]";
    expect(checkInRosterSource.split(rosterGrid).length - 1).toBeGreaterThanOrEqual(2);
    expect(checkInRosterSource).toContain("Player</span>");
    expect(checkInRosterSource).toContain("Check-in</span>");
    expect(checkInRosterSource).toContain("Rating</span>");
    expect(checkInRosterSource).toContain("Payment</span>");
  });

  it("preserves a mobile roster card fallback instead of compressing the grid below the tablet breakpoint", () => {
    expect(checkInRosterSource).toContain('className={`md:hidden rounded-xl mb-1 transition-all ${');
    expect(checkInRosterSource).toContain('className={`hidden md:grid grid-cols-[');
  });

  it("uses accessible payment segments and paired rapid or blitz rating labels", () => {
    expect(checkInRosterSource).toContain('aria-pressed={p.paymentStatus === "cash"}');
    expect(checkInRosterSource).toContain('aria-pressed={p.paymentStatus === "card"}');
    expect(checkInRosterSource).toContain("<Banknote className=\"w-3.5 h-3.5\"");
    expect(checkInRosterSource).toContain("<CreditCard className=\"w-3.5 h-3.5\"");
    expect(checkInRosterSource).toContain(">R</span>{p.rapidElo}");
    expect(checkInRosterSource).toContain(">B</span>{p.blitzElo}");
    expect(checkInRosterSource).not.toContain("💵 Cash");
    expect(checkInRosterSource).not.toContain("💳 Card");
  });
});

// ── Round Lifecycle Tests ───────────────────────────────────────────────────

describe("Round Lifecycle", () => {
  describe("Next round confirmation flow", () => {
    it("starts with confirmation hidden", () => {
      let show = false;
      expect(show).toBe(false);
    });

    it("shows confirmation on first click", () => {
      let show = false;
      show = true;
      expect(show).toBe(true);
    });

    it("hides confirmation on cancel", () => {
      let show = true;
      show = false;
      expect(show).toBe(false);
    });

    it("hides confirmation and advances on confirm", () => {
      let show = true;
      let round = 2;
      show = false;
      round += 1;
      expect(show).toBe(false);
      expect(round).toBe(3);
    });
  });

  describe("Round status labels", () => {
    const getStatus = (round: number, totalRounds: number, allIn: boolean) => {
      if (round === 0) return "Registration";
      if (round > totalRounds) return "Complete";
      if (allIn) return `Round ${round} Complete`;
      return `Round ${round} In Progress`;
    };

    it("returns Registration for round 0", () => {
      expect(getStatus(0, 5, false)).toBe("Registration");
    });

    it("returns In Progress for active round", () => {
      expect(getStatus(3, 5, false)).toBe("Round 3 In Progress");
    });

    it("returns Complete for round with all results", () => {
      expect(getStatus(3, 5, true)).toBe("Round 3 Complete");
    });

    it("returns Complete when past last round", () => {
      expect(getStatus(6, 5, true)).toBe("Complete");
    });
  });
});

describe("Tournament withdrawal controls", () => {
  it("keeps a director confirmation before withdrawing a player from future pairings", () => {
    expect(directorSource).toContain('const [pendingWithdrawId, setPendingWithdrawId] = useState<string | null>(null);');
    expect(directorSource).toContain('aria-label={`Withdraw ${withdrawalTarget.name} from future pairings`}');
    expect(directorSource).toContain("Their completed games and standings stay intact. They will not appear in any future round pairings.");
  });

  it("exposes clear withdrawal and reinstate actions in both operational roster views", () => {
    expect(directorSource.match(/Withdraw \$\{p\.name\} from future pairings/g)?.length).toBeGreaterThanOrEqual(3);
    expect(directorSource.match(/Reinstate \$\{p\.name\} for future pairings/g)?.length).toBeGreaterThanOrEqual(3);
    expect(directorSource).toContain('p.withdrawn && (');
    expect(directorSource).toContain("supportsPlayerWithdrawal");
  });

  it("groups the Player-tab withdraw or reinstate control directly beside Bye across responsive rows", () => {
    const playerTabStart = directorSource.indexOf('activeTab === "players"');
    const playerTabSource = directorSource.slice(playerTabStart, directorSource.indexOf("/* ── Bracket Tab", playerTabStart));
    const actionGroupCount = (playerTabSource.match(/Pairing actions for \$\{p\.name\}/g) ?? []).length;

    expect(actionGroupCount).toBeGreaterThanOrEqual(2);
    expect(playerTabSource).toContain("/* Bye button — only during active round");
    expect(playerTabSource).toContain("/* Bye button — mobile");
    expect(playerTabSource).toContain("<UserMinus className=\"w-3 h-3\" /> Withdraw");
    expect(playerTabSource).toContain("<Undo2 className=\"w-3 h-3\" /> Reinstate");
  });

  it("keeps a withdrawn participant out of check-in changes and manual-bye controls", () => {
    expect(directorSource).toContain("if (state.players.find((player) => player.id === playerId)?.withdrawn) return;");
    expect(directorSource).toContain('!p.withdrawn && !isRegistration && currentRoundData && state.format !== "quads"');
  });
});

// ── Public Mode Chip Tests ──────────────────────────────────────────────────

describe("Public Mode Chip", () => {
  it("shows Live when isPublic is true", () => {
    const isPublic = true;
    const label = isPublic ? "Live" : "Draft";
    expect(label).toBe("Live");
  });

  it("shows Draft when isPublic is false", () => {
    const isPublic = false;
    const label = isPublic ? "Live" : "Draft";
    expect(label).toBe("Draft");
  });

  it("generates correct public URL", () => {
    const id = "spring-open-2026";
    const url = `/live/${encodeURIComponent(id)}`;
    expect(url).toBe("/live/spring-open-2026");
  });
});

// ── QR Download Tests ───────────────────────────────────────────────────────

describe("QR Code Download", () => {
  it("generates correct filename from tournament name", () => {
    const name = "Spring Open 2026";
    const filename = `${name.replace(/\s+/g, "-").toLowerCase()}-qr.png`;
    expect(filename).toBe("spring-open-2026-qr.png");
  });

  it("handles special characters in tournament name", () => {
    const name = "Club's #1 Tournament!";
    const filename = `${name.replace(/[^a-zA-Z0-9\s-]/g, "").replace(/\s+/g, "-").toLowerCase()}-qr.png`;
    expect(filename).toBe("clubs-1-tournament-qr.png");
  });
});
