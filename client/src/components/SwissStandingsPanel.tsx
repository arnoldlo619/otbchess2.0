/**
 * SwissStandingsPanel
 *
 * A collapsible summary panel showing the final Swiss phase standings
 * alongside the elimination bracket. Displays seed, name, rating, score,
 * and Buchholz for each player who advanced (and optionally those who did not).
 *
 * Used in:
 *  - Director.tsx bracket tab (swiss_elim, elimPhase === "elimination")
 *  - Tournament.tsx public bracket view (swiss_elim)
 */

import { useState } from "react";
import { ChevronDown, ChevronUp, List } from "lucide-react";
import type { StandingRow } from "@/lib/swiss";

interface SwissStandingsPanelProps {
  /** Final Swiss standings (all players, sorted by rank) */
  standings: StandingRow[];
  /** Number of players who advanced to the bracket (top N) */
  cutoff: number;
  advancingPlayerIds?: string[];
  /** Number of Swiss rounds played */
  swissRounds: number;
  isDark: boolean;
  /** Whether to start collapsed (default: false) */
  defaultCollapsed?: boolean;
}

function seedColor(seed: number, isDark: boolean): string {
  if (seed === 1) return isDark ? "bg-amber-400/20 text-amber-300 border-amber-400/30" : "bg-amber-50 text-amber-600 border-amber-200";
  if (seed === 2) return isDark ? "bg-slate-400/20 text-slate-300 border-slate-400/30" : "bg-slate-50 text-slate-500 border-slate-200";
  if (seed === 3) return isDark ? "bg-orange-400/15 text-orange-300 border-orange-400/25" : "bg-orange-50 text-orange-500 border-orange-200";
  return isDark ? "bg-white/06 text-white/40 border-white/08" : "bg-[#FBFADA]/70 text-[#436850] border-[#ADBC9F]";
}

export function SwissStandingsPanel({
  standings,
  cutoff,
  advancingPlayerIds,
  swissRounds,
  isDark,
  defaultCollapsed = false,
}: SwissStandingsPanelProps) {
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  const [showAll, setShowAll] = useState(false);

  const advancing = advancingPlayerIds ? advancingPlayerIds.flatMap(id => { const row = standings.find(candidate => candidate.player.id === id); return row ? [row] : []; }) : standings.filter(row => !row.player.withdrawn).slice(0, cutoff);
  const advancingIds = new Set(advancing.map(row => row.player.id));
  const eliminated = standings.filter(row => !advancingIds.has(row.player.id));
  const displayElim = showAll ? eliminated : eliminated.slice(0, 3);

  return (
    <div
      className={`rounded-2xl border overflow-hidden transition-all duration-200 ${
        isDark
          ? "bg-[oklch(0.22_0.06_145)] border-white/08"
          : "bg-white border-[#ADBC9F]/70 shadow-sm"
      }`}
    >
      {/* Header */}
      <button
        onClick={() => setCollapsed((c) => !c)}
        className={`w-full flex items-center justify-between px-5 py-4 transition-colors ${
          isDark ? "hover:bg-white/03" : "hover:bg-[#FBFADA]"
        }`}
      >
        <div className="flex items-center gap-3">
          <div className={`w-8 h-8 rounded-xl flex items-center justify-center flex-shrink-0 ${
            isDark ? "bg-[#4CAF50]/15" : "bg-green-50"
          }`}>
            <List className={`w-4 h-4 ${isDark ? "text-[#4CAF50]" : "text-[#436850]"}`} />
          </div>
          <div className="text-left">
            <p
              className={`text-sm font-black tracking-tight ${isDark ? "text-white" : "text-[#12372A]"}`}
              style={{ fontFamily: "'Clash Display', sans-serif" }}
            >
              Swiss Standings
            </p>
            <p className={`text-xs mt-0.5 ${isDark ? "text-white/40" : "text-[#436850]"}`}>
              {swissRounds} round{swissRounds !== 1 ? "s" : ""} · {standings.length} players · Top {cutoff} advanced
            </p>
          </div>
        </div>
        <div className={`flex-shrink-0 ${isDark ? "text-white/30" : "text-[#436850]"}`}>
          {collapsed ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
        </div>
      </button>

      {/* Body */}
      {!collapsed && (
        <div className={`border-t ${isDark ? "border-white/06" : "border-[#ADBC9F]/70"}`}>
          {/* Column headers */}
          <div className={`grid grid-cols-[2rem_1fr_3.5rem_3.5rem] gap-x-2 px-5 py-2 ${
            isDark ? "bg-white/02" : "bg-[#FBFADA]/70/80"
          }`}>
            <span className={`text-[10px] font-bold uppercase tracking-wider ${isDark ? "text-white/25" : "text-[#436850]"}`}>#</span>
            <span className={`text-[10px] font-bold uppercase tracking-wider ${isDark ? "text-white/25" : "text-[#436850]"}`}>Player</span>
            <span className={`text-[10px] font-bold uppercase tracking-wider text-right ${isDark ? "text-white/25" : "text-[#436850]"}`}>Pts</span>
            <span className={`text-[10px] font-bold uppercase tracking-wider text-right ${isDark ? "text-white/25" : "text-[#436850]"}`}>Buch.</span>
          </div>

          {/* Advancing players */}
          <div className={`divide-y ${isDark ? "divide-white/04" : "divide-gray-50"}`}>
            {advancing.map((row, idx) => {
              const seed = idx + 1;
              return (
                <div
                  key={row.player.id}
                  className={`grid grid-cols-[2rem_1fr_3.5rem_3.5rem] gap-x-2 items-center px-5 py-2.5 transition-colors ${
                    isDark ? "hover:bg-white/02" : "hover:bg-[#FBFADA]/60"
                  }`}
                >
                  {/* Seed badge */}
                  <span className={`inline-flex items-center justify-center w-6 h-6 rounded-lg text-[10px] font-black border ${seedColor(seed, isDark)}`}>
                    {seed}
                  </span>

                  {/* Name + rating */}
                  <div className="min-w-0 flex items-center gap-2">
                    <span className={`text-sm font-semibold truncate ${isDark ? "text-white/90" : "text-[#12372A]"}`}>
                      {row.player.name}{row.player.withdrawn ? " · Withdrawn" : ""}
                    </span>
                    {row.player.elo && (
                      <span className={`flex-shrink-0 text-[10px] font-bold px-1.5 py-0.5 rounded-md ${
                        isDark ? "bg-white/06 text-white/35" : "bg-[#ADBC9F]/40 text-[#436850]"
                      }`}>
                        {row.player.elo}
                      </span>
                    )}
                  </div>

                  {/* Points */}
                  <span className={`text-sm font-black tabular-nums text-right ${isDark ? "text-white/85" : "text-[#12372A]"}`}>
                    {row.points % 1 === 0 ? row.points.toFixed(0) : row.points.toFixed(1)}
                  </span>

                  {/* Buchholz */}
                  <span className={`text-xs font-semibold tabular-nums text-right ${isDark ? "text-white/35" : "text-[#436850]"}`}>
                    {row.buchholz.toFixed(1)}
                  </span>
                </div>
              );
            })}
          </div>

          {/* Divider + eliminated players (if any) */}
          {eliminated.length > 0 && (
            <>
              <div className={`flex items-center gap-3 px-5 py-2 ${
                isDark ? "bg-white/02 border-t border-white/06" : "bg-[#FBFADA]/70/80 border-t border-[#ADBC9F]/70"
              }`}>
                <span className={`text-[10px] font-bold uppercase tracking-wider ${isDark ? "text-white/20" : "text-[#436850]/70"}`}>
                  Did not advance
                </span>
                <div className={`flex-1 h-px ${isDark ? "bg-white/06" : "bg-[#ADBC9F]"}`} />
              </div>
              <div className={`divide-y ${isDark ? "divide-white/04" : "divide-gray-50"}`}>
                {displayElim.map((row) => {
                  const rank = row.rank;
                  return (
                    <div
                      key={row.player.id}
                      className={`grid grid-cols-[2rem_1fr_3.5rem_3.5rem] gap-x-2 items-center px-5 py-2 opacity-50 transition-colors ${
                        isDark ? "hover:bg-white/02" : "hover:bg-[#FBFADA]/60"
                      }`}
                    >
                      <span className={`inline-flex items-center justify-center w-6 h-6 rounded-lg text-[10px] font-bold border ${
                        isDark ? "bg-white/04 text-white/30 border-white/06" : "bg-[#FBFADA]/70 text-[#436850]/70 border-[#ADBC9F]"
                      }`}>
                        {rank}
                      </span>
                      <div className="min-w-0 flex items-center gap-2">
                        <span className={`text-sm font-medium truncate ${isDark ? "text-white/60" : "text-[#436850]"}`}>
                          {row.player.name}{row.player.withdrawn ? " · Withdrawn" : ""}
                        </span>
                      </div>
                      <span className={`text-sm font-semibold tabular-nums text-right ${isDark ? "text-white/50" : "text-[#436850]"}`}>
                        {row.points % 1 === 0 ? row.points.toFixed(0) : row.points.toFixed(1)}
                      </span>
                      <span className={`text-xs font-medium tabular-nums text-right ${isDark ? "text-white/25" : "text-[#436850]/70"}`}>
                        {row.buchholz.toFixed(1)}
                      </span>
                    </div>
                  );
                })}
              </div>
              {eliminated.length > 3 && (
                <div className={`px-5 py-3 border-t ${isDark ? "border-white/06" : "border-[#ADBC9F]/70"}`}>
                  <button
                    onClick={() => setShowAll((s) => !s)}
                    className={`text-xs font-semibold transition-colors ${
                      isDark ? "text-white/30 hover:text-white/55" : "text-[#436850] hover:text-[#436850]"
                    }`}
                  >
                    {showAll
                      ? "Show less"
                      : `Show ${eliminated.length - 3} more eliminated player${eliminated.length - 3 !== 1 ? "s" : ""}`}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
