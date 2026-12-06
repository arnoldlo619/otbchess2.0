import { useState } from "react";
import type { Game, Player } from "@/lib/tournamentData";
import { getAdvancingPlayerId } from "@/lib/swiss";

export type ResolveTiebreak = (gameId: string, playerId: string, reason: string) => { applied: boolean; reason?: string } | Promise<{ applied: boolean; reason?: string }>;

export function TiebreakResolutionControl({ game, players, isDark, onResolve }: { game: Game; players: Player[]; isDark: boolean; onResolve?: ResolveTiebreak }) {
  const [selected, setSelected] = useState("");
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  if (game.result !== "½-½" || game.whiteId === "BYE" || game.blackId === "BYE") return null;
  const advancing = getAdvancingPlayerId(game);
  const name = (id: string) => players.find(player => player.id === id)?.name ?? id;
  const border = isDark ? "border-white/15" : "border-[#ADBC9F]";
  async function resolve() {
    if (!selected || !reason.trim() || pending || !onResolve) return;
    setPending(true);
    setError("");
    try {
      const outcome = await onResolve(game.id, selected, reason.trim());
      if (!outcome.applied) setError(outcome.reason ?? "Resolution could not be saved. Retry when connected.");
    } catch { setError("Resolution could not be saved. Retry when connected."); }
    finally { setPending(false); }
  }
  return <section aria-label={`Tiebreak for Board ${game.board}`} className={`border-t p-3 text-sm ${border} ${isDark ? "bg-amber-500/10 text-amber-100" : "bg-amber-50 text-amber-900"}`}>
    <p className="font-bold">{advancing ? `${name(advancing)} advances` : "Tiebreak required"}</p>
    <p className="mt-1">Recorded game: ½–½. {advancing ? game.advancementReason : "Both players remain in this match until the playoff or ruling is recorded."}</p>
    {!advancing && onResolve && <div className="mt-3 space-y-2">
      <label className="block font-semibold" htmlFor={`advance-${game.id}`}>Advancing player</label>
      <select id={`advance-${game.id}`} value={selected} disabled={pending} onChange={event => setSelected(event.target.value)} className={`min-h-11 w-full rounded-lg border p-2 ${border} ${isDark ? "bg-[#12372A] text-white" : "bg-white text-[#12372A]"}`}>
        <option value="">Select one of these players</option><option value={game.whiteId}>{name(game.whiteId)} (White)</option><option value={game.blackId}>{name(game.blackId)} (Black)</option>
      </select>
      <label className="block font-semibold" htmlFor={`advance-reason-${game.id}`}>Playoff or ruling reason</label>
      <textarea id={`advance-reason-${game.id}`} value={reason} disabled={pending} onChange={event => setReason(event.target.value)} className={`w-full rounded-lg border bg-transparent p-2 text-base ${border}`} />
      <button disabled={!selected || !reason.trim() || pending} onClick={() => { void resolve(); }} className="min-h-11 w-full rounded-lg bg-[#436850] p-2 font-bold text-white disabled:opacity-40">{pending ? "Saving resolution…" : "Record advancing player"}</button>
      {error && <p role="alert">{error}</p>}
    </div>}
  </section>;
}
