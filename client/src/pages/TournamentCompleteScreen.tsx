/**
 * TournamentCompleteScreen — shown on the player's phone when the tournament ends.
 * Displays a trophy hero, top-3 podium, full standings table, and a link to the
 * public tournament page. The current player's row is highlighted in the table.
 */
import { useState } from "react";
import { Link } from "wouter";
import { Trophy, ChevronRight, Users, UserPlus, Star } from "lucide-react";
import { PlayerAvatar } from "@/components/PlayerAvatar";
import { useAuth } from "@/hooks/useAuth";
import AuthModal from "@/components/AuthModal";
import type { Player } from "@/lib/tournamentData";
import type { DirectorState } from "@/lib/directorState";
import { getLargeEventOfficialResults, getOfficialTournamentStandings } from "@/lib/largeEvent";
import { resolveParticipant, type ParticipantIdentity } from "@/lib/participantIdentity";

/** Shown only to unauthenticated (guest) players after the tournament ends. */
function GuestAccountPrompt({
  isDark,
  playerDisplayName = "",
}: {
  isDark: boolean;
  tournamentId: string;
  playerDisplayName?: string;
}) {
  const { user } = useAuth();
  const [authOpen, setAuthOpen] = useState(false);
  const [authTab, setAuthTab] = useState<"signup" | "signin">("signup");

  if (user) return null; // already signed in

  const accent = isDark ? "text-[#4CAF50]" : "text-[#436850]";
  const border = isDark ? "border-[#4CAF50]/25" : "border-[#436850]/20";
  const cardBg = isDark ? "bg-[#1a2e1e]" : "bg-[#f0f7f2]";
  const textMain = isDark ? "text-white" : "text-[#12372A]";
  const textMuted = isDark ? "text-white/55" : "text-[#436850]";

  const openSignup = () => { setAuthTab("signup"); setAuthOpen(true); };
  const openSignin = () => { setAuthTab("signin"); setAuthOpen(true); };

  return (
    <>
      <div className="mx-4 mt-5">
        <div className={`rounded-2xl border ${border} ${cardBg} p-5`}>
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 bg-[#436850] rounded-xl flex items-center justify-center flex-shrink-0 shadow-md shadow-[#436850]/25">
              <Star className="w-5 h-5 text-white" strokeWidth={1.5} />
            </div>
            <div className="flex-1 min-w-0">
              <p className={`font-bold text-sm ${textMain}`}
                style={{ fontFamily: "'Clash Display', sans-serif" }}>
                Save your results &amp; join the club
              </p>
              <p className={`text-xs mt-1 leading-relaxed ${textMuted}`}>
                Create a free account to view your performance card, track your rating history, and get notified about future tournaments.
              </p>
            </div>
          </div>
          <div className="flex gap-2.5 mt-4">
            <button
              onClick={openSignup}
              className="flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-[#436850] text-white text-sm font-bold"
            >
              <UserPlus className="w-4 h-4" /> Create Account
            </button>
            <button
              onClick={openSignin}
              className={`flex-1 flex items-center justify-center gap-1.5 py-2.5 rounded-xl border ${border} text-sm font-semibold ${accent}`}
            >
              Sign In
            </button>
          </div>
        </div>
      </div>
      <AuthModal
        isOpen={authOpen}
        onClose={() => setAuthOpen(false)}
        initialTab={authTab}
        initialName={playerDisplayName}
        isDark={isDark}
      />
    </>
  );
}

interface TournamentCompleteProps {
  tournamentId: string;
  tournamentName: string;
  username: string;
  playerId?: ParticipantIdentity["playerId"];
  platform?: ParticipantIdentity["platform"];
  playerDisplayName?: string;
  players: Player[];
  state?: DirectorState;
  isDark: boolean;
  clubId?: string | null;
  clubName?: string | null;
}

const PODIUM_MEDALS = ["🥈", "🥇", "🥉"];
const PODIUM_RANKS = [2, 1, 3];
const PODIUM_HEIGHTS = ["h-20", "h-28", "h-16"];

export function TournamentCompleteScreen({
  tournamentId,
  tournamentName,
  username,
  playerId,
  platform,
  playerDisplayName = "",
  players,
  state,
  isDark,
  clubId,
  clubName,
}: TournamentCompleteProps) {
  const bg = isDark ? "bg-[#0d1f12]" : "bg-white";
  const textMain = isDark ? "text-white" : "text-[#12372A]";
  const textMuted = isDark ? "text-white/50" : "text-[#436850]";
  const cardBg = isDark ? "bg-[#1a2e1e]" : "bg-[#FBFADA]/70";
  const accent = isDark ? "text-[#4CAF50]" : "text-[#436850]";
  const accentBg = isDark ? "bg-[#4CAF50]/10" : "bg-[#436850]/08";
  const divider = isDark ? "border-white/08" : "border-[#ADBC9F]/70";

  // Sort by points desc, buchholz tiebreak, then ELO
  const sorted = state?.format === "swiss_elim" ? getOfficialTournamentStandings(state).map(row => ({ ...row.player, points: row.points })) : [...players].sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    if (b.buchholz !== a.buchholz) return b.buchholz - a.buchholz;
    return b.elo - a.elo;
  });

  const me = resolveParticipant(players, { username, playerId, platform });
  const myRank = sorted.findIndex(p => p.id === me?.id) + 1;

  const rankSuffix = (r: number) => {
    if (r === 1) return "🥇";
    if (r === 2) return "🥈";
    if (r === 3) return "🥉";
    return "";
  };

  // Podium order: 2nd, 1st, 3rd (visual left-center-right)
  const official = state?.format === "swiss_elim" ? state.officialResults ?? getLargeEventOfficialResults(state) : null;
  const podiumPlayers = [sorted[1], sorted[0], sorted[2]].filter(player => Boolean(player) && (!official || official.placements.some(placement => placement.playerId === player.id && placement.place <= 3)));

  const podiumColor = (idx: number) => {
    if (idx === 1)
      return isDark
        ? "bg-amber-400/20 text-amber-300"
        : "bg-amber-50 text-amber-600";
    if (idx === 0)
      return isDark
        ? "bg-[#436850]/20 text-[#436850]/70"
        : "bg-[#ADBC9F]/40 text-[#436850]";
    return isDark
      ? "bg-orange-400/20 text-orange-300"
      : "bg-orange-50 text-orange-600";
  };

  if (official && official.status !== "resolved") return <main className={`min-h-screen p-6 ${bg}`}><h1 className={`text-xl font-bold ${textMain}`}>Official results pending</h1><p className={`mt-3 ${textMuted}`}>{official.reason}</p><Link className="mt-4 inline-block underline" href={`/tournament/${tournamentId}`}>View bracket and qualification history</Link></main>;
  return (
    <div className={`min-h-screen ${bg} flex flex-col`}>
      {/* ── Header ─────────────────────────────────────────────────────────── */}
      <div className={`px-5 pt-safe-top pt-6 pb-4 border-b ${divider}`}>
        <span
          className={`text-xs font-bold uppercase tracking-widest ${accent}`}
        >
          OTB Chess
        </span>
        <h1 className={`text-lg font-bold ${textMain} truncate mt-1`}>
          {tournamentName}
        </h1>
      </div>

      {/* ── Trophy hero ────────────────────────────────────────────────────── */}
      <div className={`mx-4 mt-5 rounded-3xl ${accentBg} px-5 py-6 text-center`}>
        <div className="text-5xl mb-3">🏆</div>
        <h2 className={`text-2xl font-black ${textMain}`}>
          Tournament Complete!
        </h2>
        {myRank > 0 && (
          <p className={`text-sm font-semibold mt-1.5 ${accent}`}>
            You finished #{myRank} {rankSuffix(myRank)}
          </p>
        )}
      </div>

      {/* ── Podium (top 3) ─────────────────────────────────────────────────── */}
      {sorted.length >= 2 && (
        <div className="mx-4 mt-5">
          <p
            className={`text-xs font-bold uppercase tracking-wider ${accent} mb-3`}
          >
            Final Podium
          </p>
          <div className="flex items-end justify-center gap-2">
            {podiumPlayers.map((player, idx) => {
              const rank = PODIUM_RANKS[idx];
              const isMe =
                player.id === me?.id;
              return (
                <div
                  key={player.id}
                  className="flex flex-col items-center gap-1.5 flex-1"
                >
                  <span className="text-xl">{PODIUM_MEDALS[idx]}</span>
                  <PlayerAvatar
                    username={player.username}
                    name={player.name || player.username}
                    platform={player.platform ?? "chesscom"}
                    avatarUrl={player.avatarUrl}
                    size={rank === 1 ? 48 : 40}
                    className={
                      isMe
                        ? "ring-2 ring-offset-1 ring-[#4CAF50] rounded-full"
                        : ""
                    }
                  />
                  <p
                    className={`text-xs font-bold ${textMain} text-center leading-tight truncate w-full px-1`}
                  >
                    {player.name || player.username}
                  </p>
                  <div
                    className={`w-full rounded-t-xl flex items-center justify-center ${PODIUM_HEIGHTS[idx]} ${podiumColor(idx)}`}
                  >
                    <span className="text-lg font-black">#{rank}</span>
                  </div>
                  <p className={`text-xs font-semibold ${accent}`}>
                    {player.points}pts
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ── Full standings table ────────────────────────────────────────────── */}
      <div className="mx-4 mt-5">
        <p
          className={`text-xs font-bold uppercase tracking-wider ${accent} mb-2`}
        >
          Full Standings
        </p>
        <div className={`rounded-2xl overflow-hidden border ${divider}`}>
          {sorted.map((player, idx) => {
            const rank = idx + 1;
            const isMe =
              player.id === me?.id;
            return (
              <div
                key={player.id}
                className={`flex items-center gap-3 px-4 py-3 ${
                  idx < sorted.length - 1 ? `border-b ${divider}` : ""
                } ${
                  isMe
                    ? isDark
                      ? "bg-[#4CAF50]/10"
                      : "bg-[#436850]/06"
                    : idx % 2 === 0
                    ? cardBg
                    : isDark
                    ? "bg-[#0d1f12]"
                    : "bg-white"
                }`}
              >
                {/* Rank */}
                <span
                  className={`text-sm font-black w-5 text-center flex-shrink-0 ${
                    rank === 1
                      ? "text-amber-400"
                      : rank === 2
                      ? "text-[#436850]"
                      : rank === 3
                      ? "text-orange-400"
                      : textMuted
                  }`}
                >
                  {rank}
                </span>

                {/* Avatar */}
                <PlayerAvatar
                  username={player.username}
                  name={player.name || player.username}
                  platform={player.platform ?? "chesscom"}
                  avatarUrl={player.avatarUrl}
                  size={32}
                  className="flex-shrink-0"
                />

                {/* Name + ELO */}
                <div className="flex-1 min-w-0">
                  <p
                    className={`text-sm font-semibold truncate ${
                      isMe ? accent : textMain
                    }`}
                  >
                    {player.name || player.username}
                    {isMe && (
                      <span className={`ml-1 text-xs font-normal ${textMuted}`}>
                        (you)
                      </span>
                    )}
                  </p>
                  <p className={`text-xs ${textMuted}`}>{player.elo} ELO</p>
                </div>

                {/* Score */}
                <div className="text-right flex-shrink-0">
                  <p className={`text-sm font-black ${textMain}`}>
                    {player.points}
                  </p>
                  <p className={`text-xs ${textMuted}`}>
                    {player.wins}W {player.draws}D {player.losses}L
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* ── Club CTA ────────────────────────────────────────────────────────────────── */}
      {clubId && clubName && (
        <div className="mx-4 mt-5">
          <Link
            href={`/clubs/${clubId}`}
            className={`flex items-center gap-4 rounded-2xl border p-4 transition-all ${
              isDark
                ? "bg-[#1a2e1e] border-white/10 hover:border-[#4CAF50]/40"
                : "bg-white border-[#ADBC9F] hover:border-[#436850]/40"
            }`}
          >
            <div className="w-12 h-12 bg-[#436850] rounded-2xl flex items-center justify-center flex-shrink-0 shadow-md shadow-[#436850]/25">
              <Users className="w-6 h-6 text-white" strokeWidth={1.5} />
            </div>
            <div className="flex-1 min-w-0">
              <p className={`font-bold text-sm ${textMain}`}>
                Join {clubName}
              </p>
              <p className={`text-xs mt-0.5 ${textMuted}`}>
                Follow this club for future tournaments and events
              </p>
            </div>
            <ChevronRight className={`w-5 h-5 flex-shrink-0 ${textMuted}`} />
          </Link>
        </div>
      )}

      {/* ── Guest account creation prompt ────────────────────────────────────────── */}
      <GuestAccountPrompt isDark={isDark} tournamentId={tournamentId} playerDisplayName={playerDisplayName} />

      {/* ── Footer CTA ───────────────────────────────────────────────────────────────── */}
      <div className="px-4 pb-safe-bottom pb-8 pt-5 mt-auto">
        <Link
          href={`/tournament/${tournamentId}`}
          className="flex items-center justify-center gap-2 w-full py-4 rounded-2xl font-bold text-base bg-[#436850] text-white"
        >
          <Trophy className="w-5 h-5" />
          View Full Tournament Page
          <ChevronRight className="w-5 h-5" />
        </Link>
      </div>    </div>
  );
}
