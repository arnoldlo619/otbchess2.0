import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Check, Swords, X } from "lucide-react";
import { useAccessibleOverlay } from "@/hooks/useAccessibleOverlay";
import type { DirectorState } from "@/lib/directorState";
import { compareQualificationRows, getQualificationPreview, getSwissQualificationStandings, SWISS_QUALIFICATION_ORDER, type QualificationPreview } from "@/lib/largeEvent";
import { suggestElimCutoff, type StandingRow } from "@/lib/swiss";

interface SwissPhaseSummaryModalProps {
  state?: DirectorState;
  standings?: StandingRow[];
  playerCount?: number;
  isDark: boolean;
  onConfirm?: (preview: QualificationPreview) => Promise<{ applied: boolean; reason?: string }>;
  onProceed?: () => void;
  onCancel: () => void;
}

/** The exact eligible IDs and seed order reviewed here are the publication command. */
export function SwissPhaseSummaryModal({ state, standings = [], playerCount = standings.length, isDark, onConfirm, onProceed, onCancel }: SwissPhaseSummaryModalProps) {
  const eligible = state ? getSwissQualificationStandings(state).filter(row => !row.player.withdrawn) : standings.filter(row => !row.player.withdrawn);
  const eligibleCount = state ? eligible.length : Math.min(playerCount, eligible.length);
  const [cutoff, setCutoff] = useState(state?.elimCutoff ?? suggestElimCutoff(eligibleCount));
  const [order, setOrder] = useState<string[]>(eligible.map(row => row.player.id));
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [revised, setRevised] = useState(false);
  const basePreview = state ? getQualificationPreview(state, cutoff) : undefined;
  const inputFingerprint = basePreview?.fingerprint;
  const inputsRef = useRef(inputFingerprint);
  useEffect(() => {
    if (inputsRef.current !== inputFingerprint) {
      inputsRef.current = inputFingerprint;
      setOrder(eligible.map(row => row.player.id));
      setReason("");
      setError("");
      if (!sizes.includes(cutoff)) setCutoff(suggestElimCutoff(eligibleCount));
      setRevised(true);
    }
  // Competition changes require another confirmation; display-only changes do not.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inputFingerprint]);
  const preview = state ? getQualificationPreview(state, cutoff, reason.trim() ? { playerIds: order, reason } : undefined) : undefined;
  const rows = preview?.standings ?? eligible;
  const sizes = useMemo(() => {
    const values: number[] = [];
    for (let size = 2; size <= Math.min(eligibleCount, 64); size *= 2) values.push(size);
    return values;
  }, [eligibleCount]);
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  useAccessibleOverlay({ open: true, onClose: pending ? () => {} : onCancel, containerRef: dialogRef, initialFocusRef: cancelRef });
  const surface = isDark ? "bg-[oklch(0.18_0.06_145)] text-white border-white/10" : "bg-white text-[#12372A] border-[#ADBC9F]";
  const muted = isDark ? "text-white/70" : "text-[#436850]";
  const border = isDark ? "border-white/10" : "border-[#ADBC9F]/70";
  const control = `min-h-11 rounded-xl border px-3 py-2 text-sm font-semibold ${border} disabled:opacity-40`;
  const orderedRows = order.map(id => eligible.find(row => row.player.id === id)).filter((row): row is StandingRow => Boolean(row));
  function move(index: number, delta: number) {
    const next = index + delta;
    if (!orderedRows[next] || compareQualificationRows(orderedRows[index], orderedRows[next]) !== 0) return;
    const updated = [...order];
    [updated[index], updated[next]] = [updated[next], updated[index]];
    setOrder(updated);
    setError("");
  }
  async function confirm() {
    if (pending) return;
    if (revised) { setRevised(false); return; }
    if (!preview || !onConfirm) { onProceed?.(); return; }
    if (!preview.valid) return;
    setPending(true);
    setError("");
    try {
      const outcome = await onConfirm(preview);
      if (!outcome.applied) setError(outcome.reason ?? "Publication failed. Your reviewed field is retained; retry when connected.");
    } catch { setError("Publication failed. Your reviewed field is retained; retry when connected."); }
    finally { setPending(false); }
  }
  return (
    <div className="fixed inset-0 z-[10000] flex h-dvh items-center justify-center" style={{ paddingTop: "max(0.75rem, env(safe-area-inset-top, 0px))", paddingBottom: "max(0.75rem, env(safe-area-inset-bottom, 0px))", paddingLeft: "max(0.75rem, env(safe-area-inset-left, 0px))", paddingRight: "max(0.75rem, env(safe-area-inset-right, 0px))" }}>
      <div className="absolute inset-0 bg-black/65 backdrop-blur-sm" aria-hidden="true" onClick={pending ? undefined : onCancel} />
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="swiss-summary-title" tabIndex={-1} className={`relative flex min-h-0 w-full max-w-2xl flex-col overflow-hidden rounded-2xl border shadow-2xl ${surface}`} style={{ maxHeight: "min(90dvh, calc(100dvh - max(0.75rem, env(safe-area-inset-top, 0px)) - max(0.75rem, env(safe-area-inset-bottom, 0px))))" }}>
        <header className={`flex shrink-0 items-start justify-between gap-3 border-b p-4 sm:p-5 ${border}`}>
          <div className="min-w-0 break-words"><h2 id="swiss-summary-title" className="text-lg font-bold" style={{ fontFamily: "'Clash Display', sans-serif" }}>Review qualification</h2><p className={`mt-1 text-sm ${muted}`}>{state?.tournamentName ?? "Swiss Phase Complete"} · {eligibleCount} eligible players</p></div>
          <button aria-label="Close qualification review" disabled={pending} onClick={onCancel} className={`${control} shrink-0`}><X className="h-4 w-4" /></button>
        </header>
        <div className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain p-4 sm:p-5 space-y-4">
          <div role="group" aria-label="Qualifying cutoff" className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold">Advance:</span>
            {sizes.map(size => <button key={size} disabled={pending} aria-pressed={cutoff === size} onClick={() => { if (state) inputsRef.current = getQualificationPreview(state, size).fingerprint; setCutoff(size); setError(""); setRevised(false); }} className={`${control} ${cutoff === size ? (isDark ? "bg-[#4CAF50]/20 border-[#4CAF50]" : "bg-green-50 border-green-700") : ""}`}>{cutoff === size && <Check className="mr-1 inline h-4 w-4" />}Top {size}</button>)}
          </div>
          <p className={`text-base leading-relaxed ${muted}`}>Ranking: {SWISS_QUALIFICATION_ORDER}. Withdrawn players remain in Swiss history, but are not eligible for the cut.</p>
          {revised && <p role="alert" className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm">The qualifying field changed. Review the revised IDs and seeds below, then confirm again.</p>}
          <p className={`rounded-xl border p-3 text-base leading-relaxed ${border}`} aria-live="polite">{preview?.explanation ?? "Review the seeded order below."}</p>
          {basePreview && basePreview.tiedPlayerIds.length > 0 && <section className={`rounded-xl border p-3 space-y-3 ${border}`} aria-label="Director qualification resolution">
            <p className="text-sm font-semibold">All implemented criteria tie at one or more seed positions. Record the event's playoff or ruling; list order is not a competitive tiebreak.</p>
            {orderedRows.map((row, index) => basePreview.tiedPlayerIds.some(group => group.includes(row.player.id)) && <div key={row.player.id} className="flex items-center gap-2"><span className="flex-1 text-base">#{index + 1} {row.player.name}</span><button disabled={pending || !orderedRows[index - 1] || compareQualificationRows(row, orderedRows[index - 1]) !== 0} aria-label={`Move ${row.player.name} up within tie`} onClick={() => move(index, -1)} className={control}><ArrowUp className="h-4 w-4" /></button><button disabled={pending || !orderedRows[index + 1] || compareQualificationRows(row, orderedRows[index + 1]) !== 0} aria-label={`Move ${row.player.name} down within tie`} onClick={() => move(index, 1)} className={control}><ArrowDown className="h-4 w-4" /></button></div>)}
            <label className="block text-sm font-semibold" htmlFor="qualification-ruling">Playoff or ruling reason (required)</label><textarea id="qualification-ruling" value={reason} disabled={pending} onChange={event => setReason(event.target.value)} className={`w-full rounded-xl border bg-transparent p-3 text-base ${border}`} />
          </section>}
          <p className={`text-xs sm:hidden ${muted}`}>Scroll the table horizontally to view all ranking stats.</p>
          <div role="region" aria-label="Eligible Swiss ranking and exact bracket seeds" tabIndex={0} className="overflow-x-auto">
            <table className="w-full min-w-[36rem] text-sm tabular-nums"><caption className="sr-only">Eligible Swiss ranking and exact bracket seeds</caption><thead><tr className={`border-b ${border}`}><th className="p-2 text-left">Seed</th><th className="min-w-40 p-2 text-left">Player</th><th className="p-2">Pts</th><th className="p-2">Bch</th><th className="p-2">Bch1</th><th className="p-2">SB</th><th className="p-2">Rating</th></tr></thead><tbody>{rows.map((row, index) => <tr key={row.player.id} data-player-id={row.player.id} data-seed={index < cutoff ? index + 1 : undefined} className={`border-b ${border} ${index < cutoff ? (isDark ? "bg-[#4CAF50]/10" : "bg-green-50") : ""}`}><td className="p-2 font-bold whitespace-nowrap">{index < cutoff ? `#${index + 1}` : "Outside cut"}</td><td className="min-w-40 max-w-64 p-2"><span className="block break-words text-base font-semibold">{row.player.name}</span><span className={`break-all text-xs ${muted}`}>{row.player.id}</span></td><td className="p-2 text-center">{row.points}</td><td className="p-2 text-center">{row.buchholz}</td><td className="p-2 text-center">{row.buchholzCut1}</td><td className="p-2 text-center">{row.sonnebornBerger}</td><td className="p-2 text-center">{row.player.pairingRating ?? row.player.elo ?? 1200}</td></tr>)}</tbody></table>
          </div>
          {state?.players.some(player => player.withdrawn) && <p className={`text-sm ${muted}`}>Withdrawn (history retained): {state.players.filter(player => player.withdrawn).map(player => player.name).join(", ")}</p>}
          {preview?.reason && <p className={`text-sm ${muted}`}>{preview.reason}</p>}
          {error && <p role="alert" className={isDark ? "text-red-300 text-sm" : "text-red-700 text-sm"}>{error}</p>}
        </div>
        <footer className={`flex shrink-0 gap-2 border-t p-4 sm:p-5 ${border}`}>
          <button ref={cancelRef} disabled={pending} onClick={onCancel} className={control}>Cancel</button>
          <button disabled={pending || (!revised && Boolean(preview && !preview.valid))} onClick={() => { void confirm(); }} className="min-h-11 flex-1 rounded-xl bg-[#436850] px-4 py-2 text-sm font-bold text-white disabled:opacity-40"><Swords className="mr-2 inline h-4 w-4" />{pending ? "Publishing…" : revised ? "Review revised field" : "Publish bracket"}</button>
          </footer>
      </div>
    </div>
  );
}
