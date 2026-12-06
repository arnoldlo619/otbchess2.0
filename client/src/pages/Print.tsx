/*
 * OTB Chess — Printable Pairings Sheet
 * Design: Clean, high-contrast print layout — black on white, no decorative colors
 * Sections:
 *   1. Tournament header (name, venue, date, format, time control)
 *   2. Current round pairing slips (one per board, cut-apart style)
 *   3. Wall chart (all rounds × all players, cross-table)
 *   4. Live standings table
 * Print media: @media print hides all screen chrome, shows only the document
 */

import { useState, useMemo, useEffect } from "react";
import { Link, useParams } from "wouter";
import { useTheme } from "@/contexts/ThemeContext";
import { NavLogo } from "@/components/NavLogo";
import { ThemeToggle } from "@/components/ThemeToggle";
import {
  DEMO_TOURNAMENT,
  FLAG_EMOJI,
  type Player,
  type Game,
  type Round,
} from "@/lib/tournamentData";
import { loadTournamentState, type DirectorState } from "@/lib/directorState";
import { computeStandings, type StandingRow } from "@/lib/swiss";
import { getLargeEventOfficialResults, getOfficialTournamentStandings } from "@/lib/largeEvent";
import { calculateQuadStandings, type QuadSettings } from "@/lib/quads";
import { getTournamentConfig, registerTournament } from "@/lib/tournamentRegistry";
import { getTournamentFormatLabel } from "@/lib/formatRegistry";
import {
  Crown,
  Printer,
  ChevronLeft,
  Shield,
  MapPin,
  Calendar,
  Clock,
  Users,
  Trophy,
} from "lucide-react";
import { TiebreakersGuide } from "@/components/TiebreakersGuide";
import { CrossTableGuide } from "@/components/CrossTableGuide";
import { BracketPrintSection } from "@/components/BracketPrintSection";

// ─── Helpers ──────────────────────────────────────────────────────────────────
function resultSymbol(result: string, side: "white" | "black"): string {
  if (result === "*") return "·";
  if (result === "½-½") return "½";
  if (side === "white") return result === "1-0" ? "1" : "0";
  return result === "0-1" ? "1" : "0";
}

function resultForPlayer(playerId: string, game: Game): string {
  if (game.result === "*") return "·";
  if (game.whiteId === playerId) return resultSymbol(game.result, "white");
  if (game.blackId === playerId) return resultSymbol(game.result, "black");
  return "";
}

function colorForPlayer(playerId: string, game: Game): "W" | "B" | null {
  if (game.whiteId === playerId) return "W";
  if (game.blackId === playerId) return "B";
  return null;
}

function opponentFor(playerId: string, game: Game, players: Player[]): Player | null {
  const oppId = game.whiteId === playerId ? game.blackId : game.whiteId;
  return players.find((p) => p.id === oppId) ?? null;
}

// ─── Print Styles (injected via <style> tag) ──────────────────────────────────
const PRINT_CSS = `
@media print {
  /* ── Chrome & layout ── */
  .no-print { display: none !important; }
  .print-only { display: block !important; }

  /* Force white paper background everywhere */
  html, body {
    background: white !important;
    color: black !important;
    font-size: 11pt;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }

  /* Remove screen padding from the outer wrapper */
  .print-page { padding: 0 !important; }

  /* ── Section page breaks ── */
  /* Each major section starts on a fresh page */
  .print-section {
    page-break-before: always;
    break-before: page;
  }
  /* The very first section must NOT get a forced break */
  .print-section:first-of-type {
    page-break-before: auto;
    break-before: auto;
  }

  /* ── Pairing slips ── */
  .print-break { page-break-after: always; break-after: page; }
  .pairing-slip {
    break-inside: avoid;
    page-break-inside: avoid;
    border: 1px solid #ccc !important;
    background: white !important;
  }

  /* ── Tiebreakers & Cross-Table guide cards ── */
  /* Each card (rounded-2xl) should not split across pages */
  .guide-card {
    break-inside: avoid;
    page-break-inside: avoid;
    border: 1px solid #ddd !important;
    background: white !important;
    margin-bottom: 1rem;
  }
  /* Card headers keep their light background tint */
  .guide-card-header {
    background: #f5f7f5 !important;
    border-bottom: 1px solid #ddd !important;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }

  /* ── Tables ── */
  table {
    border-collapse: collapse;
    width: 100%;
    font-size: 9pt;
  }
  th, td {
    border: 1px solid #e0e0e0 !important;
    padding: 4pt 6pt !important;
    background: white !important;
    color: black !important;
  }
  thead tr {
    background: #f0f0f0 !important;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  /* Avoid table rows splitting across pages */
  tr { break-inside: avoid; page-break-inside: avoid; }

  /* ── Standings table ── */
  .standings-table { font-size: 9pt; }

  /* ── Cross-table overflow ── */
  /* Allow horizontal scroll tables to wrap on print */
  .overflow-x-auto { overflow: visible !important; }

  /* ── Typography ── */
  h1, h2, h3 { color: black !important; }
  a { color: black !important; text-decoration: none !important; }

  /* ── Color pill badges — preserve background tints ── */
  .print-badge {
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
    border: 1px solid #ccc !important;
  }

  /* ── Footer ── */
  .print-footer {
    position: fixed;
    bottom: 0;
    left: 0;
    right: 0;
    font-size: 8pt;
    color: #999;
    text-align: center;
    border-top: 1px solid #eee;
    padding: 4pt 0;
    background: white;
  }

  /* ── Info/highlight boxes ── */
  .guide-highlight {
    background: #f5f5f5 !important;
    border: 1px solid #ddd !important;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
    break-inside: avoid;
    page-break-inside: avoid;
  }

  /* ── Tiebreak order summary list items ── */
  .guide-list-item {
    background: #f8f8f8 !important;
    border: 1px solid #e8e8e8 !important;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
    break-inside: avoid;
  }
}

@media screen {
  .print-only { display: none; }
}
`;

// ─── Pairing Slip ─────────────────────────────────────────────────────────────
function PairingSlip({
  game,
  players,
  tournamentName,
  round,
  timeControl,
  ratingType,
  isDark,
}: {
  game: Game;
  players: Player[];
  tournamentName: string;
  round: number;
  timeControl: string;
  ratingType: "rapid" | "blitz";
  isDark: boolean;
}) {
  const ratingLabel = ratingType === "blitz" ? "\u{1F525} Blitz" : "\u26A1 Rapid";
  const white = players.find((p) => p.id === game.whiteId)!;
  const black = players.find((p) => p.id === game.blackId)!;

  return (
    <div
      className={`pairing-slip border-2 rounded-xl p-5 transition-colors ${
        isDark
          ? "border-white/15 bg-[oklch(0.22_0.06_145)]"
          : "border-[#ADBC9F] bg-white"
      }`}
      style={{ breakInside: "avoid" }}
    >
      {/* Slip header */}
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2">
          <div className="w-5 h-5 bg-[#436850] rounded flex items-center justify-center flex-shrink-0">
            <Crown className="w-3 h-3 text-white" strokeWidth={2.5} />
          </div>
          <span
            className={`text-xs font-bold uppercase tracking-widest ${isDark ? "text-white/50" : "text-[#436850]"}`}
            style={{ fontFamily: "'Clash Display', sans-serif" }}
          >
            {tournamentName}
          </span>
        </div>
        <div className="flex items-center gap-3">
          <span
            className={`text-xs font-semibold px-2.5 py-1 rounded-full ${
              isDark ? "bg-[#436850]/30 text-[#4CAF50]" : "bg-[#436850]/10 text-[#436850]"
            }`}
          >
            Round {round}
          </span>
          <span
            className={`text-xs font-semibold px-2.5 py-1 rounded-full border ${
              isDark ? "border-white/15 text-white/50" : "border-[#ADBC9F] text-[#436850]"
            }`}
          >
            Board {game.board}
          </span>
        </div>
      </div>

      {/* Players */}
      <div className="space-y-3">
        {/* White */}
        <div
          className={`flex items-center gap-3 p-3 rounded-lg ${
            isDark ? "bg-white/08" : "bg-[#FBFADA]/70"
          }`}
        >
          <div
            className={`w-8 h-8 rounded border-2 flex-shrink-0 flex items-center justify-center text-xs font-bold ${
              isDark ? "bg-white/90 border-white/30 text-[#12372A]" : "bg-white border-[#ADBC9F] text-[#12372A]/85"
            }`}
          >
            W
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span
                className={`font-bold text-sm ${isDark ? "text-white" : "text-[#12372A]"}`}
                style={{ fontFamily: "'Clash Display', sans-serif" }}
              >
                {white.name}
              </span>
              {white.title && (
                <span className="text-xs font-bold text-[#436850] bg-[#436850]/10 px-1.5 py-0.5 rounded">
                  {white.title}
                </span>
              )}
              <span className="text-xs">{FLAG_EMOJI[white.country]}</span>
            </div>
            <span className={`text-xs ${isDark ? "text-white/40" : "text-[#436850]"}`}>
              @{white.username} · {white.elo} {ratingLabel}
            </span>
          </div>
          <div className={`text-right ${isDark ? "text-white/60" : "text-[#436850]"}`}>
            <p className={`text-lg font-bold ${isDark ? "text-white" : "text-[#12372A]"}`}>{white.points}</p>
            <p className="text-xs">pts</p>
          </div>
        </div>

        {/* VS divider */}
        <div className="flex items-center gap-3">
          <div className={`flex-1 h-px ${isDark ? "bg-white/08" : "bg-[#ADBC9F]/40"}`} />
          <span className={`text-xs font-bold ${isDark ? "text-white/30" : "text-[#436850]/70"}`}>VS</span>
          <div className={`flex-1 h-px ${isDark ? "bg-white/08" : "bg-[#ADBC9F]/40"}`} />
        </div>

        {/* Black */}
        <div
          className={`flex items-center gap-3 p-3 rounded-lg ${
            isDark ? "bg-white/04" : "bg-[#FBFADA]/70/60"
          }`}
        >
          <div
            className={`w-8 h-8 rounded border-2 flex-shrink-0 flex items-center justify-center text-xs font-bold ${
              isDark
                ? "bg-[oklch(0.12_0.04_145)] border-white/10 text-white/60"
                : "bg-[#12372A] border-[#436850]/40 text-white"
            }`}
          >
            B
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span
                className={`font-bold text-sm ${isDark ? "text-white" : "text-[#12372A]"}`}
                style={{ fontFamily: "'Clash Display', sans-serif" }}
              >
                {black.name}
              </span>
              {black.title && (
                <span className="text-xs font-bold text-[#436850] bg-[#436850]/10 px-1.5 py-0.5 rounded">
                  {black.title}
                </span>
              )}
              <span className="text-xs">{FLAG_EMOJI[black.country]}</span>
            </div>
            <span className={`text-xs ${isDark ? "text-white/40" : "text-[#436850]"}`}>
              @{black.username} · {black.elo} {ratingLabel}
            </span>
          </div>
          <div className={`text-right ${isDark ? "text-white/60" : "text-[#436850]"}`}>
            <p className={`text-lg font-bold ${isDark ? "text-white" : "text-[#12372A]"}`}>{black.points}</p>
            <p className="text-xs">pts</p>
          </div>
        </div>
      </div>

      {/* Result entry line */}
      <div
        className={`mt-4 pt-4 border-t flex items-center justify-between ${
          isDark ? "border-white/08" : "border-[#ADBC9F]/70"
        }`}
      >
        <div className="flex items-center gap-4">
          <span className={`text-xs ${isDark ? "text-white/30" : "text-[#436850]"}`}>Result:</span>
          <div className="flex gap-2">
            {["1-0", "½-½", "0-1"].map((r) => (
              <span
                key={r}
                className={`text-xs font-mono font-bold px-2.5 py-1 rounded border ${
                  isDark ? "border-white/15 text-white/50" : "border-[#ADBC9F] text-[#436850]"
                }`}
              >
                {r}
              </span>
            ))}
          </div>
        </div>
        <div className={`flex items-center gap-2 text-xs ${isDark ? "text-white/30" : "text-[#436850]"}`}>
          <Clock className="w-3 h-3" />
          {timeControl}
        </div>
      </div>
    </div>
  );
}

// ─── Wall Chart ───────────────────────────────────────────────────────────────
function WallChart({
  players,
  rounds,
  isDark,
  totalRounds,
  currentRound,
}: {
  players: Player[];
  rounds: Round[];
  isDark: boolean;
  totalRounds: number;
  currentRound: number;
}) {
  const standingRows = computeStandings(players, rounds);
  const standings = standingRows.map((r) => r.player);

  // Build a lookup: playerId → round number → { result, color, opponent }
  const lookup: Record<string, Record<number, { res: string; color: "W" | "B"; oppName: string; oppElo: number }>> = {};
  standings.forEach((p) => {
    lookup[p.id] = {};
    rounds.forEach((round) => {
      const game = round.games.find((g) => g.whiteId === p.id || g.blackId === p.id);
      if (game) {
        const color = colorForPlayer(p.id, game)!;
        const res = resultForPlayer(p.id, game);
        const opp = opponentFor(p.id, game, players);
        lookup[p.id][round.number] = {
          res,
          color,
          oppName: opp?.name.split(" ")[0] ?? "BYE",
          oppElo: opp?.elo ?? 0,
        };
      }
    });
  });

  const headerBg = isDark ? "bg-[oklch(0.20_0.06_145)]" : "bg-[#FBFADA]";
  const rowBg = isDark ? "bg-[oklch(0.22_0.06_145)]" : "bg-white";
  const altRowBg = isDark ? "bg-[oklch(0.24_0.06_145)]" : "bg-[#FBFADA]/70/60";
  const borderColor = isDark ? "border-white/08" : "border-[#ADBC9F]/70";
  const textMuted = isDark ? "text-white/40" : "text-[#436850]";
  const textMain = isDark ? "text-white" : "text-[#12372A]";

  return (
    <div className={`rounded-xl border overflow-hidden ${isDark ? "border-white/08" : "border-[#ADBC9F]/70"}`}>
      <div className={`overflow-x-auto`}>
        <table className="w-full text-sm border-collapse">
          <caption className="sr-only">Tournament wall chart</caption>
          <thead>
            <tr className={headerBg}>
              <th scope="col" className={`text-left px-4 py-3 text-xs font-bold uppercase tracking-wider ${textMuted} border-b ${borderColor} w-8`}>#</th>
              <th scope="col" className={`text-left px-4 py-3 text-xs font-bold uppercase tracking-wider ${textMuted} border-b ${borderColor}`}>Player</th>
              <th scope="col" className={`text-center px-3 py-3 text-xs font-bold uppercase tracking-wider ${textMuted} border-b ${borderColor} w-16`}>ELO</th>
              {Array.from({ length: totalRounds }, (_, i) => i + 1).map((r) => (
                <th
                  key={r}
                  scope="col"
                  className={`text-center px-3 py-3 text-xs font-bold uppercase tracking-wider border-b ${borderColor} w-20 ${
                    r === currentRound
                      ? isDark ? "text-[#4CAF50]" : "text-[#436850]"
                      : textMuted
                  }`}
                >
                  R{r}
                </th>
              ))}
              <th scope="col" className={`text-center px-4 py-3 text-xs font-bold uppercase tracking-wider ${textMuted} border-b ${borderColor} w-16`}>Pts</th>
              <th scope="col" className={`text-center px-4 py-3 text-xs font-bold uppercase tracking-wider ${textMuted} border-b ${borderColor} w-20`}>Buch.</th>
            </tr>
          </thead>
          <tbody>
            {standings.map((player, idx) => {
              const isTop3 = idx < 3;
              const medals = ["🥇", "🥈", "🥉"];
              return (
                <tr
                  key={player.id}
                  className={`transition-colors ${idx % 2 === 0 ? rowBg : altRowBg} ${
                    isTop3 ? (isDark ? "border-l-2 border-l-[#4CAF50]" : "border-l-2 border-l-[#436850]") : ""
                  }`}
                >
                  {/* Rank */}
                  <td className={`px-4 py-3 border-b ${borderColor} text-center`}>
                    {isTop3 ? (
                      <span className="text-base">{medals[idx]}</span>
                    ) : (
                      <span className={`text-xs font-bold ${textMuted}`}>{idx + 1}</span>
                    )}
                  </td>

                  {/* Player */}
                  <th scope="row" className={`px-4 py-3 border-b text-left font-normal ${borderColor}`}>
                    <div className="flex items-center gap-2">
                      <span className={`font-semibold ${textMain}`} style={{ fontFamily: "'Clash Display', sans-serif" }}>
                        {player.name}
                      </span>
                      {player.title && (
                        <span className="text-xs font-bold text-[#436850] bg-[#436850]/10 px-1.5 py-0.5 rounded">
                          {player.title}
                        </span>
                      )}
                      <span className="text-xs">{FLAG_EMOJI[player.country]}</span>
                    </div>
                    <span className={`text-xs ${textMuted}`}>@{player.username}</span>
                  </th>

                  {/* ELO */}
                  <td className={`px-3 py-3 border-b ${borderColor} text-center`}>
                    <span className={`text-xs font-mono font-bold ${
                      player.elo >= 2200 ? "text-purple-500"
                      : player.elo >= 2000 ? "text-amber-500"
                      : player.elo >= 1800 ? "text-sky-500"
                      : textMuted
                    }`}>
                      {player.elo}
                    </span>
                  </td>

                  {/* Round cells */}
                  {Array.from({ length: totalRounds }, (_, i) => i + 1).map((r) => {
                    const cell = lookup[player.id]?.[r];
                    const isCurrentRound = r === currentRound;
                    return (
                      <td
                        key={r}
                        className={`px-3 py-3 border-b ${borderColor} text-center ${
                          isCurrentRound
                            ? isDark ? "bg-[#436850]/10" : "bg-[#436850]/04"
                            : ""
                        }`}
                      >
                        {cell ? (
                          <div className="flex flex-col items-center gap-0.5">
                            <span
                              className={`text-sm font-bold tabular-nums ${
                                cell.res === "1" ? "text-emerald-500"
                                : cell.res === "0" ? isDark ? "text-white/30" : "text-[#436850]/70"
                                : cell.res === "½" ? "text-blue-500"
                                : isDark ? "text-white/20" : "text-[#436850]/50"
                              }`}
                            >
                              {cell.res}
                            </span>
                            <div className="flex items-center gap-0.5">
                              <span
                                className={`text-[9px] font-bold px-1 rounded ${
                                  cell.color === "W"
                                    ? isDark ? "bg-white/20 text-white/60" : "bg-[#ADBC9F] text-[#436850]"
                                    : isDark ? "bg-white/08 text-white/30" : "bg-[#12372A] text-white"
                                }`}
                              >
                                {cell.color}
                              </span>
                              <span className={`text-[9px] ${textMuted} truncate max-w-[36px]`}>
                                {cell.oppName}
                              </span>
                            </div>
                          </div>
                        ) : (
                          <span className={`text-xs ${textMuted}`}>—</span>
                        )}
                      </td>
                    );
                  })}

                  {/* Points */}
                  <td className={`px-4 py-3 border-b ${borderColor} text-center`}>
                    <span className={`text-base font-bold tabular-nums ${textMain}`}>
                      {player.points}
                    </span>
                  </td>

                  {/* Buchholz */}
                  <td className={`px-4 py-3 border-b ${borderColor} text-center`}>
                    <span className={`text-xs font-mono ${textMuted}`}>{player.buchholz}</span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ─── Standings Table ──────────────────────────────────────────────────────────
function StandingsTable({ players, rounds, isDark, isQuads = false, quadSection, quadSettings, officialRows, podiumPlayerIds }: {
  players: Player[];
  rounds: Round[];
  isDark: boolean;
  isQuads?: boolean;
  quadSection?: { id: string; name: string; type: "quad" | "bottom_swiss"; playerIds: string[]; orderIndex?: number; ratingMin?: number; ratingMax?: number; localSeeds?: Record<string, number>; status?: "pending" | "in_progress" | "completed" };
  quadSettings?: Pick<QuadSettings, "tiebreakOrder">;
  officialRows?: StandingRow[];
  podiumPlayerIds?: string[];
}) {
  const standingRows = useMemo(() => {
    if (officialRows) return officialRows;
    if (!isQuads || !quadSection) return computeStandings(players, rounds);
    const games = rounds.flatMap((round) => round.games);
    const section = {
      ...quadSection,
      orderIndex: quadSection.orderIndex ?? 0,
      ratingMin: quadSection.ratingMin ?? 0,
      ratingMax: quadSection.ratingMax ?? 0,
      localSeeds: quadSection.localSeeds ?? {},
      status: quadSection.status ?? "completed",
    };
    const playerById = new Map(players.map((player) => [player.id, player]));
    return calculateQuadStandings(section, games, players, quadSettings?.tiebreakOrder).flatMap((row) => {
      const player = playerById.get(row.playerId);
      return player ? [{
        player,
        rank: row.finalRank,
        points: row.score,
        buchholz: 0,
        buchholzCut1: 0,
        sonnebornBerger: row.sonnebornBerger,
        wins: row.wins,
        draws: row.draws,
        losses: row.losses,
        matchW: 0,
        matchD: 0,
        matchL: 0,
      }] : [];
    });
  }, [isQuads, players, quadSection, quadSettings?.tiebreakOrder, rounds, officialRows]);
  const medals = ["🥇", "🥈", "🥉"];
  const borderColor = isDark ? "border-white/08" : "border-[#ADBC9F]/70";
  const textMuted = isDark ? "text-white/40" : "text-[#436850]";
  const textMain = isDark ? "text-white" : "text-[#12372A]";
  const rowBg = isDark ? "bg-[oklch(0.22_0.06_145)]" : "bg-white";
  const altRowBg = isDark ? "bg-[oklch(0.24_0.06_145)]" : "bg-[#FBFADA]/70/60";

  return (
    <div className={`rounded-xl border overflow-hidden ${isDark ? "border-white/08" : "border-[#ADBC9F]/70"}`}>
      <table className="w-full text-sm border-collapse">
        <caption className="sr-only">Tournament standings</caption>
        <thead>
          <tr className={isDark ? "bg-[oklch(0.20_0.06_145)]" : "bg-[#FBFADA]"}>
            {["#", "Player", "ELO", "W", "D", "L", "Pts", isQuads ? "SB" : "Buchholz"].map((h) => (
              <th
                key={h}
                scope="col"
                className={`px-4 py-3 text-xs font-bold uppercase tracking-wider ${textMuted} border-b ${borderColor} ${
                  h === "Player" ? "text-left" : "text-center"
                }`}
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {standingRows.map((row, i) => (
            <tr key={row.player.id} className={`transition-colors ${i % 2 === 0 ? rowBg : altRowBg}`}>
              <td className={`px-4 py-3 border-b ${borderColor} text-center`}>
                {i < 3 && (!podiumPlayerIds || podiumPlayerIds.includes(row.player.id)) ? (
                  <span className="text-base">{medals[i]}</span>
                ) : (
                  <span className={`text-xs font-bold ${textMuted}`}>{row.rank}</span>
                )}
              </td>
              <th scope="row" className={`px-4 py-3 border-b text-left font-normal ${borderColor}`}>
                <div className="flex items-center gap-2">
                  <span className={`font-semibold ${textMain}`} style={{ fontFamily: "'Clash Display', sans-serif" }}>
                    {row.player.name}
                  </span>
                  {row.player.title && (
                    <span className="text-xs font-bold text-[#436850] bg-[#436850]/10 px-1.5 py-0.5 rounded">
                      {row.player.title}
                    </span>
                  )}
                  <span className="text-xs">{FLAG_EMOJI[row.player.country] ?? ""}</span>
                </div>
                <span className={`text-xs ${textMuted}`}>@{row.player.username}</span>
              </th>
              <td className={`px-4 py-3 border-b ${borderColor} text-center`}>
                <span className={`text-xs font-mono font-bold ${
                  row.player.elo >= 2200 ? "text-purple-500"
                  : row.player.elo >= 2000 ? "text-amber-500"
                  : row.player.elo >= 1800 ? "text-sky-500"
                  : textMuted
                }`}>{row.player.elo}</span>
              </td>
              {[row.wins, row.draws, row.losses].map((v, vi) => (
                <td key={vi} className={`px-4 py-3 border-b ${borderColor} text-center`}>
                  <span className={`text-sm font-semibold tabular-nums ${
                    vi === 0 ? "text-emerald-500"
                    : vi === 1 ? "text-blue-500"
                    : isDark ? "text-white/30" : "text-[#436850]/70"
                  }`}>{v}</span>
                </td>
              ))}
              <td className={`px-4 py-3 border-b ${borderColor} text-center`}>
                <span className={`text-base font-bold tabular-nums ${textMain}`}>{row.points % 1 === 0 ? row.points : `${Math.floor(row.points)}½`}</span>
              </td>
              <td className={`px-4 py-3 border-b ${borderColor} text-center`}>
                <span className={`text-xs font-mono ${textMuted}`}>{isQuads ? (row.sonnebornBerger ?? 0).toFixed(2) : row.buchholz.toFixed(1)}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────────
export default function PrintPage() {
  const { theme } = useTheme();
  const isDark = theme === "dark";
  const params = useParams<{ id: string }>();
  const tournamentId = params?.id ?? "otb-demo-2026";
  const isDemo = tournamentId === "otb-demo-2026";

  // Server-fetched state for tournaments not in localStorage
  const [serverState, setServerState] = useState<{
    players: Player[];
    rounds: Round[];
    currentRound: number;
    totalRounds: number;
    format: string;
    name: string;
    venue: string;
    date: string;
    status: string;
    quadSections?: NonNullable<import("@/lib/directorState").DirectorState["quadSections"]>;
    quadSettings?: import("@/lib/quads").QuadSettings;
    swissRounds?: DirectorState["swissRounds"];
    elimPhase?: DirectorState["elimPhase"];
    elimPlayers?: DirectorState["elimPlayers"];
    elimCutoff?: DirectorState["elimCutoff"];
    bracketPublication?: DirectorState["bracketPublication"];
    officialResults?: DirectorState["officialResults"];
  } | null>(null);
  const [serverLoading, setServerLoading] = useState(false);
  const [serverNotFound, setServerNotFound] = useState(false);

  // Load real tournament state; fall back to DEMO_TOURNAMENT for the demo route
  const realState = useMemo(() => loadTournamentState(tournamentId), [tournamentId]);
  const realConfig = useMemo(() => getTournamentConfig(tournamentId), [tournamentId]);

  // If not in localStorage and not demo, fetch from server
  useEffect(() => {
    if (isDemo || realState) return;
    setServerLoading(true);
    fetch(`/api/public/tournament/${encodeURIComponent(tournamentId)}`)
      .then(r => r.ok ? r.json() : null)
      .then((data: (Partial<DirectorState> & { venue?: string; date?: string }) | null) => {
        if (!data) { setServerNotFound(true); setServerLoading(false); return; }
        setServerState({
          players: (data.players ?? []) as Player[],
          rounds: (data.rounds ?? []) as Round[],
          currentRound: data.currentRound ?? 0,
          totalRounds: data.totalRounds ?? 0,
          format: data.format ?? "swiss",
          name: data.tournamentName ?? "Tournament",
          venue: data.venue ?? "",
          date: data.date ?? "",
          status: data.status ?? "completed",
          quadSections: data.quadSections,
          quadSettings: data.quadSettings,
          swissRounds: data.swissRounds,
          elimPhase: data.elimPhase,
          elimPlayers: data.elimPlayers,
          elimCutoff: data.elimCutoff,
          bracketPublication: data.bracketPublication,
          officialResults: data.officialResults,
        });
        setServerLoading(false);
      })
      .catch(() => { setServerNotFound(true); setServerLoading(false); });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tournamentId]);

  // Detect elimination/swiss_elim format early so we can default to bracket tab
  const earlyConfig = useMemo(() => getTournamentConfig(tournamentId), [tournamentId]);
  const isElimFormatEarly = earlyConfig?.format === "elimination" || earlyConfig?.format === "swiss_elim";
  const [activeSection, setActiveSection] = useState<"slips" | "wallchart" | "standings" | "tiebreakers" | "crosstable-guide" | "bracket">(
    isElimFormatEarly ? "bracket" : "slips"
  );

  const ratingType: "rapid" | "blitz" = realConfig?.ratingType === "blitz" ? "blitz" : "rapid";

  // Determine the effective state: localStorage > server fetch > demo (demo only)
  const effectiveState = realState ?? serverState;
  const effectiveFormat = realConfig?.format ?? effectiveState?.format ?? "swiss";
  const effectiveQuadSections = realState?.quadSections ?? serverState?.quadSections ?? [];
  const effectiveQuadSettings = realState?.quadSettings ?? serverState?.quadSettings;
  const largeEventState = !isDemo && effectiveFormat === "swiss_elim" && effectiveState
    ? { ...effectiveState, tournamentId, tournamentName: realConfig?.name ?? (effectiveState as { name?: string }).name ?? "Tournament", format: "swiss_elim", roundMinutes: 25 } as DirectorState
    : undefined;
  const officialRows = largeEventState ? getOfficialTournamentStandings(largeEventState) : undefined;
  const official = largeEventState ? largeEventState.officialResults ?? getLargeEventOfficialResults(largeEventState) : undefined;
  const officialResolved = official?.status === "resolved";
  const podiumPlayerIds = official ? officialResolved ? official.placements.filter(placement => placement.place <= 3).map(placement => placement.playerId) : [] : undefined;
  const tournament = isDemo ? DEMO_TOURNAMENT : effectiveState ? {
    name: realConfig?.name ?? (effectiveState as { name?: string }).name ?? "Tournament",
    venue: realConfig?.venue ?? (effectiveState as { venue?: string }).venue ?? "",
    date: realConfig?.date ?? (effectiveState as { date?: string }).date ?? new Date().toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }),
    timeControl: realConfig?.timePreset ?? "Standard",
    format: effectiveFormat,
    rounds: effectiveFormat === "swiss_elim" ? effectiveState.totalRounds : realConfig?.rounds ?? effectiveState.totalRounds,
    currentRound: effectiveState.currentRound,
    players: effectiveState.players,
    roundData: effectiveState.rounds,
  } : null;
  const currentRound = tournament ? (tournament.roundData as typeof DEMO_TOURNAMENT.roundData).find((r) => r.number === tournament.currentRound) : null;
  const players = tournament?.players ?? [];

  // Detect elimination/swiss_elim format
  const isElimFormat = effectiveFormat === "elimination" || effectiveFormat === "swiss_elim";
  const swissRoundsCount = effectiveState?.swissRounds ?? realConfig?.swissPhaseRounds ?? realConfig?.swissRounds ?? 0;
  const elimStartRound = effectiveFormat === "swiss_elim" ? swissRoundsCount + 1 : 1;

  const sectionTabs = [
    ...(isElimFormat ? [{ id: "bracket" as const, label: "Bracket", icon: "🏆" }] : []),
    { id: "slips" as const, label: "Pairing Slips", icon: "📋" },
    { id: "wallchart" as const, label: "Wall Chart", icon: "📊" },
    { id: "standings" as const, label: "Standings", icon: "🏆" },
    { id: "tiebreakers" as const, label: "Tiebreakers", icon: "⚖️" },
    { id: "crosstable-guide" as const, label: "Cross-Table Guide", icon: "🔢" },
  ];

  // Show loading skeleton while fetching from server
  if (!isDemo && !effectiveState && (serverLoading || !serverNotFound)) {
    return (
      <div className={`min-h-screen flex items-center justify-center ${isDark ? "bg-[oklch(0.18_0.05_145)]" : "bg-[#F7FAF8]"}`}>
        <div className="text-center">
          <div className="w-10 h-10 border-2 border-[#4CAF50] border-t-transparent rounded-full animate-spin mx-auto mb-4" />
          <p className={`text-sm ${isDark ? "text-white/50" : "text-[#436850]"}`}>Loading tournament data…</p>
        </div>
      </div>
    );
  }

  // Show not-found state if server returned 404
  if (!isDemo && !effectiveState && serverNotFound) {
    return (
      <div className={`min-h-screen flex items-center justify-center ${isDark ? "bg-[oklch(0.18_0.05_145)]" : "bg-[#F7FAF8]"}`}>
        <div className="text-center max-w-md px-6">
          <div className="text-5xl mb-4">⛔</div>
          <h1 className={`text-xl font-bold mb-2 ${isDark ? "text-white" : "text-[#12372A]"}`}>Tournament Not Found</h1>
          <p className={`text-sm mb-6 ${isDark ? "text-white/50" : "text-[#436850]"}`}>This tournament could not be loaded. It may not be publicly visible, or the link may be incorrect.</p>
          <Link href="/" className="inline-flex items-center gap-2 px-4 py-2 bg-[#436850] text-white text-sm font-semibold rounded-lg hover:bg-[#2A4A32] transition-colors">
            ← Home
          </Link>
        </div>
      </div>
    );
  }

  // At this point tournament is guaranteed non-null (either demo or effectiveState)
  const safeTournament = tournament!;

  return (
    <>
      <style>{PRINT_CSS}</style>

      <div
        className={`min-h-screen transition-colors duration-300 ${
          isDark ? "bg-[oklch(0.18_0.05_145)]" : "bg-[#F7FAF8]"
        }`}
      >
        {/* ── Top Bar (no-print) ────────────────────────────────────────────────────── */}
        <header
          className={`no-print sticky top-0 z-40 border-b otb-header-safe transition-colors duration-300 ${
            isDark
              ? "bg-[oklch(0.20_0.06_145)]/95 backdrop-blur-md border-white/08"
              : "bg-white/95 backdrop-blur-md border-[#ADBC9F]/70"
          }`}
        >
          <div className="max-w-5xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
            {/* Left: breadcrumb */}
            <div className="flex items-center gap-2.5">
              <NavLogo />
              <span className={`text-sm ${isDark ? "text-white/20" : "text-[#436850]/70"}`}>/</span>
              <Link
                href={isDemo ? "/tournament/otb-demo-2026" : `/tournament/${tournamentId}`}
                className={`flex items-center gap-1 text-sm transition-colors ${
                  isDark ? "text-white/50 hover:text-white/80" : "text-[#436850] hover:text-[#12372A]"
                }`}
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                Standings
              </Link>
              <span className={`text-sm ${isDark ? "text-white/20" : "text-[#436850]/70"}`}>/</span>
              <div className="flex items-center gap-1.5">
                <Printer className="w-3.5 h-3.5 text-[#436850]" />
                <span
                  className={`text-sm font-semibold ${isDark ? "text-white" : "text-[#12372A]"}`}
                  style={{ fontFamily: "'Clash Display', sans-serif" }}
                >
                  Print
                </span>
              </div>
            </div>

            {/* Right: Director + Print + Theme */}
            <div className="flex items-center gap-2">
              <Link
                href={isDemo ? "/tournament/otb-demo-2026/manage" : `/tournament/${tournamentId}/manage`}
                className={`hidden sm:flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-md border transition-colors ${
                  isDark
                    ? "border-[#4CAF50]/30 text-[#4CAF50] hover:bg-[#436850]/20"
                    : "border-[#436850]/30 text-[#436850] hover:bg-[#436850]/08"
                }`}
              >
                <Shield className="w-3.5 h-3.5" />
                Director
              </Link>
              <button
                onClick={() => window.print()}
                className="flex items-center gap-2 px-4 py-2 bg-[#436850] text-white text-xs font-semibold rounded-lg hover:bg-[#2A4A32] transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg shadow-[#436850]/30"
              >
                <Printer className="w-3.5 h-3.5" />
                Print / Save PDF
              </button>
              <ThemeToggle />
            </div>
          </div>
        </header>

        {/* ── Content ──────────────────────────────────────────────────────── */}
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8 print-page space-y-8">

          {/* ── Tournament Header ─────────────────────────────────────────── */}
          <div
            className={`rounded-2xl border overflow-hidden ${
              isDark ? "border-white/08" : "border-[#ADBC9F]/70"
            }`}
          >
            {/* Green accent bar */}
            <div className="h-1.5 bg-gradient-to-r from-[#436850] via-[#4CAF50] to-[#436850]" />
            <div
              className={`px-6 py-6 ${isDark ? "bg-[oklch(0.22_0.06_145)]" : "bg-white"}`}
            >
              <div className="flex items-start justify-between gap-4 flex-wrap">
                <div>
                  <div className="flex items-center gap-2 mb-2">
                    <div className="w-8 h-8 bg-[#436850] rounded-lg flex items-center justify-center">
                      <Crown className="w-4 h-4 text-white" strokeWidth={2} />
                    </div>
                    <span
                      className={`text-xs font-bold uppercase tracking-widest ${isDark ? "text-[#4CAF50]" : "text-[#436850]"}`}
                      style={{ fontFamily: "'Clash Display', sans-serif" }}
                    >
                      OTB Chess
                    </span>
                  </div>
                  <h1
                    className={`text-2xl font-bold tracking-tight ${isDark ? "text-white" : "text-[#12372A]"}`}
                    style={{ fontFamily: "'Clash Display', sans-serif" }}
                  >
                    {safeTournament.name}
                  </h1>
                  <div className="flex flex-wrap gap-4 mt-3">
                    {[
                      { icon: MapPin, text: safeTournament.venue },
                      { icon: Calendar, text: safeTournament.date },
                      { icon: Clock, text: `Time Control: ${safeTournament.timeControl}` },
                      { icon: Trophy, text: `${getTournamentFormatLabel(safeTournament.format)} · ${safeTournament.rounds} Rounds` },
                      { icon: Users, text: `${players.length} Players` },
                      { icon: Trophy, text: `${ratingType === "blitz" ? "\u{1F525} Blitz" : "\u26A1 Rapid"} ELO` },
                    ].map(({ icon: Icon, text }) => (
                      <div key={text} className="flex items-center gap-1.5">
                        <Icon className={`w-3.5 h-3.5 ${isDark ? "text-[#4CAF50]" : "text-[#436850]"}`} />
                        <span className={`text-xs ${isDark ? "text-white/60" : "text-[#436850]"}`}>{text}</span>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="text-right">
                  <div
                    className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl ${
                      isDark ? "bg-[#436850]/20 text-[#4CAF50]" : "bg-[#436850]/08 text-[#436850]"
                    }`}
                  >
                    <span className="w-2 h-2 rounded-full bg-current animate-pulse" />
                    <span className="text-sm font-bold" style={{ fontFamily: "'Clash Display', sans-serif" }}>
                      Round {safeTournament.currentRound} of {safeTournament.rounds}
                    </span>
                  </div>
                  <p className={`text-xs mt-1.5 ${isDark ? "text-white/30" : "text-[#436850]"}`}>
                    Printed {new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* ── Section Tabs (no-print) ───────────────────────────────────── */}
          <div className={`no-print flex gap-1 p-1 rounded-xl w-fit ${isDark ? "bg-white/08" : "bg-[#ADBC9F]/40"}`}>
            {sectionTabs.map((tab) => (
              <button
                key={tab.id}
                onClick={() => setActiveSection(tab.id)}
                className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-all ${
                  activeSection === tab.id
                    ? isDark
                      ? "bg-[#436850] text-white shadow-sm"
                      : "bg-white text-[#12372A] shadow-sm"
                    : isDark
                    ? "text-white/50 hover:text-white/70"
                    : "text-[#436850] hover:text-[#12372A]"
                }`}
              >
                <span>{tab.icon}</span>
                {tab.label}
              </button>
            ))}
          </div>

          {/* ── Pairing Slips ─────────────────────────────────────────────── */}
          {activeSection === "slips" && (
            <div className="space-y-6 print-section">
              <div className="flex items-center justify-between">
                <div>
                  <h2
                    className={`text-lg font-bold ${isDark ? "text-white" : "text-[#12372A]"}`}
                    style={{ fontFamily: "'Clash Display', sans-serif" }}
                  >
                    Round {safeTournament.currentRound} — Pairing Slips
                  </h2>
                  <p className={`text-sm mt-0.5 ${isDark ? "text-white/40" : "text-[#436850]"}`}>
                    Cut along the dashed lines and place one slip on each board before the round begins.
                  </p>
                </div>
                <span
                  className={`text-xs font-semibold px-3 py-1.5 rounded-full ${
                    isDark ? "bg-[#436850]/20 text-[#4CAF50]" : "bg-[#436850]/10 text-[#436850]"
                  }`}
                >
                  {currentRound?.games.length ?? 0} boards
                </span>
              </div>

              {/* Cut guide */}
              <div
                className={`flex items-center gap-3 px-4 py-2.5 rounded-lg border border-dashed text-xs ${
                  isDark ? "border-white/15 text-white/30" : "border-[#ADBC9F] text-[#436850]"
                }`}
              >
                <span>✂</span>
                <span>Cut along dashed lines · One slip per board · Players keep their copy after the game</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {currentRound?.games.map((game) => (
                  <PairingSlip
                    key={game.id}
                    game={game}
                    players={players}
                    tournamentName={safeTournament.name}
                    round={safeTournament.currentRound}
                    timeControl={safeTournament.timeControl}
                    ratingType={ratingType}
                    isDark={isDark}
                  />
                ))}
              </div>

              {/* All rounds slips summary */}
              <div className={`mt-6 pt-6 border-t ${isDark ? "border-white/08" : "border-[#ADBC9F]/70"}`}>
                <h3
                  className={`text-sm font-bold mb-4 ${isDark ? "text-white/50" : "text-[#436850]"}`}
                  style={{ fontFamily: "'Clash Display', sans-serif" }}
                >
                  Previous Rounds
                </h3>
                <div className="space-y-3">
                  {safeTournament.roundData
                    .filter((r) => r.number < safeTournament.currentRound)
                    .reverse()
                    .map((round) => (
                      <div
                        key={round.number}
                        className={`rounded-xl border px-5 py-4 ${
                          isDark ? "bg-[oklch(0.22_0.06_145)] border-white/06" : "bg-white border-[#ADBC9F]/70"
                        }`}
                      >
                        <div className="flex items-center justify-between mb-3">
                          <span
                            className={`text-xs font-bold uppercase tracking-widest ${isDark ? "text-white/40" : "text-[#436850]"}`}
                          >
                            Round {round.number}
                          </span>
                          <span className={`text-xs ${isDark ? "text-[#4CAF50]" : "text-[#436850]"} font-medium`}>
                            Complete
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-x-6 gap-y-2">
                          {round.games.map((g) => {
                            const w = players.find((p) => p.id === g.whiteId);
                            const b = players.find((p) => p.id === g.blackId);
                            return (
                              <div key={g.id} className="flex items-center gap-2 text-xs">
                                <span className={`font-medium ${isDark ? "text-white/70" : "text-[#12372A]/85"}`}>
                                  Bd {g.board}
                                </span>
                                <span className={`truncate ${isDark ? "text-white/50" : "text-[#436850]"}`}>
                                  {w?.name.split(" ")[0]}
                                </span>
                                <span
                                  className={`font-mono font-bold px-1.5 py-0.5 rounded text-[10px] flex-shrink-0 ${
                                    g.result === "1-0" ? "bg-emerald-100 text-emerald-700"
                                    : g.result === "0-1" ? "bg-red-100 text-red-600"
                                    : "bg-blue-100 text-blue-600"
                                  }`}
                                >
                                  {g.result}
                                </span>
                                <span className={`truncate ${isDark ? "text-white/50" : "text-[#436850]"}`}>
                                  {b?.name.split(" ")[0]}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                </div>
              </div>
            </div>
          )}

          {/* ── Wall Chart ────────────────────────────────────────────────── */}
          {activeSection === "wallchart" && (
            <div className="space-y-4 print-section">
              <div>
                <h2
                  className={`text-lg font-bold ${isDark ? "text-white" : "text-[#12372A]"}`}
                  style={{ fontFamily: "'Clash Display', sans-serif" }}
                >
                  Wall Chart — All Rounds
                </h2>
                <p className={`text-sm mt-0.5 ${isDark ? "text-white/40" : "text-[#436850]"}`}>
                  Cross-table showing results, colors, and opponents for every player across all rounds.
                  Highlighted column = current round.
                </p>
              </div>
              <WallChart players={players} rounds={safeTournament.roundData as Round[]} isDark={isDark} totalRounds={safeTournament.rounds} currentRound={safeTournament.currentRound} />
              <p className={`text-xs ${isDark ? "text-white/25" : "text-[#436850]/70"}`}>
                W = White pieces · B = Black pieces · 1 = Win · ½ = Draw · 0 = Loss · · = In progress
              </p>
            </div>
          )}

          {/* ── Standings ─────────────────────────────────────────────────── */}
          {activeSection === "standings" && (
            <div className="space-y-4 print-section">
              <div>
                <h2
                  className={`text-lg font-bold ${isDark ? "text-white" : "text-[#12372A]"}`}
                  style={{ fontFamily: "'Clash Display', sans-serif" }}
                >
                  Current Standings
                </h2>
                <p className={`text-sm mt-0.5 ${isDark ? "text-white/40" : "text-[#436850]"}`}>
                  {effectiveFormat === "swiss_elim"
                    ? officialResolved ? "Official final and consolation placements; recorded game points are unchanged." : "Final placements are pending director resolution. Recorded game statistics are shown."
                    : effectiveFormat === "quads"
                    ? `Sorted by points, then Head-to-Head, then Sonneborn-Berger. Updated after Round ${safeTournament.currentRound - 1}.`
                    : `Sorted by points, then Buchholz tiebreak, then ${ratingType === "blitz" ? "Blitz" : "Rapid"} ELO. Updated after Round ${safeTournament.currentRound - 1}.`
                  }
                </p>
              </div>
              {effectiveFormat === "quads" && effectiveQuadSections.length > 0 ? (
                // Quads: render independent per-section standings tables
                <div className="space-y-6">
                  {effectiveQuadSections.map((section) => {
                    const sectionPlayerIds = new Set(section.playerIds);
                    const sectionPlayers = players.filter(p => sectionPlayerIds.has(p.id));
                    const sectionRounds = (safeTournament.roundData as Round[]).map(r => ({
                      ...r,
                      games: r.games.filter((g) =>
                        sectionPlayerIds.has(g.whiteId) && sectionPlayerIds.has(g.blackId)
                      ),
                    }));
                    return (
                      <div key={section.id}>
                        <h3 className={`text-base font-bold mb-2 ${isDark ? "text-white/80" : "text-[#12372A]"}`}
                          style={{ fontFamily: "'Clash Display', sans-serif" }}>
                          {section.name}
                        </h3>
                        <StandingsTable
                          players={sectionPlayers}
                          rounds={sectionRounds}
                          isDark={isDark}
                          isQuads
                          quadSection={section}
                          quadSettings={effectiveQuadSettings}
                        />
                      </div>
                    );
                  })}
                  <p className={`text-xs ${isDark ? "text-white/25" : "text-[#436850]/70"}`}>
                    Tiebreak: Sonneborn-Berger (opponent scores weighted by result) · W = Wins · D = Draws · L = Losses
                  </p>
                </div>
              ) : (
                <>
                  <StandingsTable players={players} rounds={safeTournament.roundData as Round[]} isDark={isDark} isQuads={effectiveFormat === "quads"} officialRows={officialRows} podiumPlayerIds={podiumPlayerIds} />
                  <p className={`text-xs ${isDark ? "text-white/25" : "text-[#436850]/70"}`}>
                    {effectiveFormat === "quads"
                      ? "Tiebreak: Sonneborn-Berger (opponent scores weighted by result) · W = Wins · D = Draws · L = Losses"
                      : "Tiebreak: Buchholz (sum of opponents' scores) · W = Wins · D = Draws · L = Losses"
                    }
                  </p>
                </>
              )}
            </div>
          )}

          {/* ── Elimination Bracket ──────────────────────────────────────────── */}
          {activeSection === "bracket" && isElimFormat && (
            <BracketPrintSection
              rounds={safeTournament.roundData as Round[]}
              players={players}
              isDark={isDark}
              elimStartRound={elimStartRound}
              tournamentName={safeTournament.name}
            />
          )}

          {/* ── Tiebreakers Guide ────────────────────────────────────────────────── */}
          {activeSection === "tiebreakers" && (() => {
            const liveStandings = computeStandings(players, safeTournament.roundData as Round[]);
            return (
              <div className="print-section">
                <TiebreakersGuide
                  isDark={isDark}
                  standings={liveStandings}
                  rounds={safeTournament.roundData as Round[]}
                />
              </div>
            );
          })()}

          {/* ── Cross-Table Guide ─────────────────────────────────────────────── */}
          {activeSection === "crosstable-guide" && (
            <div className="print-section"><CrossTableGuide isDark={isDark} /></div>
          )}

          {/* ── Footer ────────────────────────────────────────────────────── */}
          <div
            className={`pt-6 border-t flex items-center justify-between text-xs ${
              isDark ? "border-white/08 text-white/25" : "border-[#ADBC9F]/70 text-[#436850]/70"
            }`}
          >
            <span>Generated by OTB Chess · otbchess.club</span>
            <span>
              {safeTournament.name} · Round {safeTournament.currentRound}/{safeTournament.rounds}
            </span>
          </div>
        </div>
      </div>
    </>
  );
}
