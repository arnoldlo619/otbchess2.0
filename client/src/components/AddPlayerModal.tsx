/*
 * AddPlayerModal — Director can manually add a player to the tournament.
 *
 * Modes:
 *   chess.com  — enter username → auto-fetch rapid ELO from chess.com API
 *   lichess    — enter username → auto-fetch rating from Lichess API
 *   manual     — enter name + ELO directly (no API lookup)
 *   csv        — paste or drop a CSV file; intelligent upsert preview + bulk action
 *
 * CSV upsert logic:
 *   • New username  → status "add"    (green NEW badge)
 *   • Existing username → status "update" (amber UPDATE badge, shows ELO/name diff)
 *   • Validation error → status "error"  (red, skipped)
 *
 * UX: pressing Enter at any point in the single-add flow adds the player and
 * resets the form so the director can immediately type the next player.
 * Modal closes only via Cancel / ✕ / Escape.
 */

import { useState, useEffect, useRef, useCallback, useMemo, DragEvent } from "react";
import { createPortal } from "react-dom";
import { useTheme } from "@/contexts/ThemeContext";
import { toast } from "sonner";
import { nanoid } from "nanoid";
import {
  X,
  Search,
  User,
  Loader2,
  CheckCircle2,
  AlertCircle,
  UserPlus,
  Upload,
  FileText,
  Download,
  ChevronRight,
  Trash2,
  RefreshCw,
  ArrowRight,
} from "lucide-react";
import type { Player } from "@/lib/tournamentData";
import { parseRosterCsv, serializeRosterCsv, type RosterCsvRow as CsvRow } from "@/lib/rosterCsv";
import { toProxiedAvatarUrl } from "@/hooks/useChessAvatar";

import {
  createChessComTournamentPlayer,
  fetchPlayerLookupWithRetry,
  lookupChessCom,
  type ChessComLookupResult,
} from "@/lib/playerLookup";

export { lookupChessCom } from "@/lib/playerLookup";
// ─── Types ────────────────────────────────────────────────────────────────────

type Platform = "chess.com" | "lichess" | "manual" | "csv";
type LookupResult = ChessComLookupResult;

/** Payload delivered to the parent via onBulkUpsert */
export interface BulkUpsertPayload {
  /** Brand-new players to add */
  toAdd: Player[];
  /** Existing players to patch: id + fields to update */
  toUpdate: { id: string; patch: Partial<Pick<Player, "name" | "elo">> }[];
}

// ─── Design tokens ────────────────────────────────────────────────────────────

const G = "#436850";
const G_RING = "rgba(77,105,64,0.25)";
const G_BG = "rgba(77,105,64,0.08)";
const AMBER = "#D97706";
const AMBER_BG = "rgba(217,119,6,0.08)";
const _AMBER_RING = "rgba(217,119,6,0.25)";

// ─── ELO lookup helpers ─────────────────────────────────────────────────────────

async function lookupLichess(username: string): Promise<LookupResult> {
  // Route through the server-side proxy to avoid CORS and IP-based rate limiting
  const res = await fetchPlayerLookupWithRetry(`/api/lichess/player/${encodeURIComponent(username.toLowerCase())}`);
  if (res.status === 404) throw new Error("Player not found on Lichess");
  if (res.status === 429) throw new Error("Rate limited — try again in a moment");
  if (!res.ok) throw new Error(`Lichess lookup failed (${res.status})`);
  const data = await res.json();
  const perfs = data.perfs ?? {};
  const rapidElo: number | undefined = perfs.rapid?.rating ?? undefined;
  const blitzElo: number | undefined = perfs.blitz?.rating ?? undefined;
  const elo =
    rapidElo ?? blitzElo ?? perfs.bullet?.rating ?? perfs.classical?.rating ?? 1500;
  return {
    name: data.profile?.realName || data.username,
    username: data.username,
    elo,
    rapidElo,
    blitzElo,
    country: data.profile?.country,
    title: data.title,
  };
}

// ─── Sample CSV template ──────────────────────────────────────────────────────

const SAMPLE_CSV = `name,username,elo
Magnus Carlsen,MagnusCarlsen,2882
Hikaru Nakamura,hikaru,2794
Fabiano Caruana,FabianoCaruana,2804
Ian Nepomniachtchi,lachessis,2758
`;

function downloadSampleCsv() {
  const blob = new Blob([SAMPLE_CSV], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "players_template.csv";
  a.click();
  URL.revokeObjectURL(url);
}

// ─── Platform selector ────────────────────────────────────────────────────────

function PlatformPill({
  value,
  active,
  onClick,
  isDark,
  disabled = false,
}: {
  value: Platform;
  active: boolean;
  onClick: () => void;
  isDark: boolean;
  disabled?: boolean;
}) {
  const labels: Record<Platform, string> = {
    "chess.com": "chess.com",
    lichess: "Lichess",
    manual: "Manual",
    csv: "Import CSV",
  };
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="disabled:opacity-50 flex-1 py-2 rounded-lg text-sm font-semibold transition-all duration-200"
      style={{
        background: active ? G : isDark ? "rgba(255,255,255,0.06)" : "#F3F4F6",
        color: active ? "#FFFFFF" : isDark ? "rgba(255,255,255,0.55)" : "#6B7280",
        boxShadow: active ? `0 2px 8px ${G_RING}` : "none",
        fontSize: value === "csv" ? 12 : undefined,
      }}
    >
      {labels[value]}
    </button>
  );
}

// ─── CSV Import Panel ─────────────────────────────────────────────────────────

interface CsvPanelProps {
  isDark: boolean;
  existingPlayers: Pick<Player, "id" | "username" | "name" | "elo">[];
  onBulkUpsert: (payload: BulkUpsertPayload) => void;
  ratingType: "rapid" | "blitz";
  onBusyChange: (busy: boolean) => void;
}

function CsvPanel({ isDark, existingPlayers, onBulkUpsert, ratingType, onBusyChange }: CsvPanelProps) {
  const [rawText, setRawText] = useState("");
  const [rows, setRows] = useState<CsvRow[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [parseError, setParseError] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);
  const importingRef = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const processText = useCallback(
    (text: string) => {
      if (importingRef.current) return;
      setRawText(text);
      if (!text.trim()) { setRows([]); setParseError(""); return; }
      try {
        const parsed = parseRosterCsv(text, existingPlayers);
        setRows(parsed);
        setParseError("");
      } catch (error) {
        setParseError(error instanceof Error ? error.message : "Could not parse CSV. Check the format and try again.");
        setRows([]);
      }
    },
    [existingPlayers]
  );

  // Keep upsert classifications current without losing retryable lookup errors.
  useEffect(() => {
    if (!rawText || importingRef.current) return;
    try {
      const parsed = parseRosterCsv(rawText, existingPlayers);
      setRows(previous => parsed.map(row => {
        const prior = previous.find(item => item.username === row.username && item.name === row.name && item.eloInput === row.eloInput);
        if (prior?.error === "Duplicate in CSV") return { ...row, status: "error", error: prior.error };
        return prior?.lookupError ? { ...row, lookupError: prior.lookupError } : row;
      }));
    } catch { /* processText already displays malformed source errors. */ }
  }, [existingPlayers]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleFile = (file: File) => {
    if (!file || importingRef.current) return;
    const reader = new FileReader();
    reader.onload = (event) => { if (mountedRef.current) processText(String(event.target?.result ?? "")); };
    reader.onerror = () => { if (mountedRef.current) setParseError("Could not read this file. Try uploading it again or paste its contents."); };
    reader.readAsText(file);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files[0];
    if (file) handleFile(file);
  };

  const addRows = rows.filter((r) => r.status === "add");
  const updateRows = rows.filter((r) => r.status === "update");
  const errorRows = rows.filter((r) => r.status === "error" || r.lookupError);
  const actionableRows = [...addRows, ...updateRows];

  const handleBulkUpsert = async () => {
    if (importingRef.current || actionableRows.length === 0) return;
    importingRef.current = true;
    setImporting(true);
    onBusyChange(true);
    try {
      const prepared = new Map<number, Player>();
      const failures = new Map<number, string>();
      let cursor = 0;
      // Limit provider traffic; supplied ratings and existing players need no lookup.
      await Promise.all(Array.from({ length: Math.min(3, addRows.length) }, async () => {
        while (cursor < addRows.length) {
          const row = addRows[cursor++];
          try {
            const player: Player = row.elo === null
              ? { ...createChessComTournamentPlayer(await lookupChessCom(row.username), ratingType), name: row.name }
              : { id: nanoid(), name: row.name, username: row.username, elo: row.elo,
                  country: "Unknown", wins: 0, draws: 0, losses: 0, points: 0, buchholz: 0, colorHistory: [] };
            prepared.set(row.rowNum, player);
          } catch (error) {
            failures.set(row.rowNum, error instanceof Error ? error.message : "Rating lookup failed. Retry or supply an ELO.");
          }
        }
      }));
      if (!mountedRef.current) return;
      const toAdd = addRows.flatMap(row => {
        const player = prepared.get(row.rowNum);
        return player ? [player] : [];
      });
      const toUpdate = updateRows.flatMap(row => {
        const existing = existingPlayers.find(player => player.username.trim().toLowerCase() === row.username);
        if (!existing) return [];
        const patch: Partial<Pick<Player, "name" | "elo">> = {};
        if (row.name !== existing.name) patch.name = row.name;
        // Omitted ELO must never overwrite an existing player's rating.
        if (row.eloInput && row.elo !== null && row.elo !== existing.elo) patch.elo = row.elo;
        return Object.keys(patch).length ? [{ id: existing.id, patch }] : [];
      });
      const remaining = rows.filter(row => row.status === "error" || failures.has(row.rowNum))
        .map(row => failures.has(row.rowNum) ? { ...row, lookupError: failures.get(row.rowNum) } : row);
      // Remove successful rows from the source too, so a rerender/retry cannot replay them.
      setRawText(serializeRosterCsv(remaining));
      setRows(remaining);
      if (toAdd.length || toUpdate.length) onBulkUpsert({ toAdd, toUpdate });
    } finally {
      importingRef.current = false;
      if (mountedRef.current) {
        setImporting(false);
        onBusyChange(false);
      }
    }
  };

  const textAreaBorder = isDragging
    ? `1.5px solid ${G}`
    : isDark ? "1.5px solid rgba(255,255,255,0.12)" : "1.5px solid #D1D5DB";

  return (
    <div className="space-y-4" aria-busy={importing}>
      <p className="text-sm leading-relaxed" style={{ color: isDark ? "rgba(255,255,255,0.75)" : "#374151" }}>
        Import names and usernames. ELO is optional: new players use their Chess.com {ratingType === "blitz" ? "Blitz" : "Rapid"} rating; existing players keep their current rating. Accounts without rated games use the standard 1200 fallback.
      </p>
      {/* Drop zone / file picker */}
      <div>
        <div className="flex items-center justify-between mb-2">
          <label
            className="text-xs font-semibold uppercase tracking-widest"
            style={{ color: isDark ? "rgba(255,255,255,0.40)" : "#9CA3AF" }}
          >
            CSV File or Paste
          </label>
          <button
            type="button"
            onClick={downloadSampleCsv}
            className="flex items-center gap-1 text-xs font-medium transition-opacity hover:opacity-70"
            style={{ color: G }}
          >
            <Download className="w-3 h-3" />
            Sample template
          </button>
        </div>

        {/* Drag-and-drop zone */}
        <div
          onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          onClick={() => { if (!importingRef.current) fileInputRef.current?.click(); }}
          className="flex flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed cursor-pointer transition-all duration-200 py-4 mb-3"
          style={{
            borderColor: isDragging ? G : isDark ? "rgba(255,255,255,0.15)" : "#D1D5DB",
            background: isDragging
              ? G_BG
              : isDark ? "rgba(255,255,255,0.02)" : "#FAFAFA",
          }}
        >
          <Upload
            className="w-5 h-5"
            style={{ color: isDragging ? G : isDark ? "rgba(255,255,255,0.30)" : "#9CA3AF" }}
          />
          <p className="text-xs" style={{ color: isDark ? "rgba(255,255,255,0.40)" : "#9CA3AF" }}>
            Drop a <strong>.csv</strong> file here, or{" "}
            <span style={{ color: G, fontWeight: 600 }}>click to browse</span>
          </p>
          <input
            aria-label="Upload CSV file"
            ref={fileInputRef}
            type="file"
            accept=".csv,.tsv,.txt"
            disabled={importing}
            className="hidden"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) handleFile(f); e.target.value = ""; }}
          />
        </div>

        {/* Paste area */}
        <textarea
          aria-label="Paste CSV data"
          disabled={importing}
          value={rawText}
          onChange={(e) => processText(e.target.value)}
          placeholder={"name,username\nMagnus Carlsen,MagnusCarlsen\nHikaru Nakamura,hikaru"}
          rows={5}
          className="w-full rounded-xl border outline-none transition-all duration-200 font-mono resize-none"
          style={{
            padding: "10px 14px",
            fontSize: 12,
            background: isDark ? "oklch(0.25 0.07 145)" : "#FAFAFA",
            border: textAreaBorder,
            color: isDark ? "#FFFFFF" : "#12372A",
            lineHeight: 1.6,
          }}
          onFocus={(e) => { e.target.style.borderColor = G; e.target.style.boxShadow = `0 0 0 3px ${G_RING}`; }}
          onBlur={(e) => { e.target.style.borderColor = isDark ? "rgba(255,255,255,0.12)" : "#D1D5DB"; e.target.style.boxShadow = "none"; }}
        />

        {parseError && (
          <div
            className="mt-2 flex items-center gap-2 rounded-xl border p-2.5 text-xs"
            style={{
              background: isDark ? "rgba(239,68,68,0.10)" : "#FEF2F2",
              border: `1.5px solid ${isDark ? "rgba(239,68,68,0.25)" : "#FECACA"}`,
              color: isDark ? "#FCA5A5" : "#DC2626",
            }}
          >
            <AlertCircle className="w-3.5 h-3.5 flex-shrink-0" />
            {parseError}
          </div>
        )}
      </div>

      {/* Preview table */}
      {rows.length > 0 && (
        <div>
          {/* Summary bar */}
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-3 text-xs font-semibold flex-wrap">
              {addRows.length > 0 && (
                <span style={{ color: G }}>
                  <UserPlus className="inline w-3.5 h-3.5 mr-1" />
                  {addRows.length} new
                </span>
              )}
              {updateRows.length > 0 && (
                <span style={{ color: AMBER }}>
                  <RefreshCw className="inline w-3.5 h-3.5 mr-1" />
                  {updateRows.length} update{updateRows.length !== 1 ? "s" : ""}
                </span>
              )}
              {errorRows.length > 0 && (
                <span style={{ color: isDark ? "#FCA5A5" : "#DC2626" }}>
                  <AlertCircle className="inline w-3.5 h-3.5 mr-1" />
                  {errorRows.length} need attention
                </span>
              )}
            </div>
            {rawText && (
              <button
                type="button"
                disabled={importing}
                onClick={() => { if (!importingRef.current) { setRawText(""); setRows([]); setParseError(""); } }}
                className="flex items-center gap-1 text-xs transition-opacity hover:opacity-70"
                style={{ color: isDark ? "rgba(255,255,255,0.35)" : "#9CA3AF" }}
              >
                <Trash2 className="w-3 h-3" /> Clear
              </button>
            )}
          </div>

          {/* Scrollable table */}
          <div
            className="rounded-xl border overflow-hidden"
            style={{ border: `1px solid ${isDark ? "rgba(255,255,255,0.10)" : "#E5E7EB"}` }}
          >
            <div className="overflow-auto" style={{ maxHeight: 240 }}>
              <table className="w-full text-xs border-collapse">
                <caption className="sr-only">Imported player review</caption>
                <thead>
                  <tr style={{ background: isDark ? "rgba(255,255,255,0.04)" : "#F9FAFB" }}>
                    {["#", "Name", "Username", "ELO", "Action"].map((h) => (
                      <th
                        key={h}
                        scope="col"
                        className="text-left px-3 py-2 font-semibold"
                        style={{
                          color: isDark ? "rgba(255,255,255,0.40)" : "#6B7280",
                          borderBottom: `1px solid ${isDark ? "rgba(255,255,255,0.08)" : "#E5E7EB"}`,
                        }}
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const isError = row.status === "error" || Boolean(row.lookupError);
                    const isUpdate = row.status === "update";
                    const isAdd = row.status === "add" && !row.lookupError;

                    const rowBg = isError
                      ? isDark ? "rgba(239,68,68,0.06)" : "#FFF5F5"
                      : isUpdate
                      ? isDark ? "rgba(217,119,6,0.06)" : "#FFFBF0"
                      : "transparent";

                    // Detect what changed for update rows
                    const nameChanged = isUpdate && row.existing && row.name !== row.existing.name;
                    const eloChanged = isUpdate && row.existing && row.elo !== row.existing.elo;

                    return (
                      <tr
                        key={row.rowNum}
                        style={{
                          background: rowBg,
                          borderBottom: `1px solid ${isDark ? "rgba(255,255,255,0.05)" : "#F3F4F6"}`,
                        }}
                      >
                        {/* Row number */}
                        <td className="px-3 py-2" style={{ color: isDark ? "rgba(255,255,255,0.30)" : "#9CA3AF" }}>
                          {row.rowNum}
                        </td>

                        {/* Name — show diff for update rows */}
                        <th scope="row" className="px-3 py-2 max-w-[110px] text-left font-normal">
                          {isUpdate && nameChanged ? (
                            <div className="flex flex-col gap-0.5">
                              <span className="line-through text-[10px]" style={{ color: isDark ? "rgba(255,255,255,0.30)" : "#9CA3AF" }}>
                                {row.existing?.name}
                              </span>
                              <span className="font-semibold truncate" style={{ color: AMBER }}>
                                {row.name}
                              </span>
                            </div>
                          ) : (
                            <span className="font-medium truncate block" style={{ color: isDark ? "#FFFFFF" : "#12372A" }}>
                              {row.name || <span style={{ color: isDark ? "rgba(255,255,255,0.25)" : "#D1D5DB" }}>—</span>}
                            </span>
                          )}
                        </th>

                        {/* Username */}
                        <td className="px-3 py-2 font-mono truncate max-w-[90px]" style={{ color: isDark ? "rgba(255,255,255,0.65)" : "#374151" }}>
                          {row.username || <span style={{ color: isDark ? "rgba(255,255,255,0.25)" : "#D1D5DB" }}>—</span>}
                        </td>

                        {/* ELO — show diff for update rows */}
                        <td className="px-3 py-2">
                          {isUpdate && eloChanged ? (
                            <div className="flex items-center gap-1">
                              <span className="line-through text-[10px]" style={{ color: isDark ? "rgba(255,255,255,0.30)" : "#9CA3AF" }}>
                                {row.existing?.elo}
                              </span>
                              <ArrowRight className="w-2.5 h-2.5 flex-shrink-0" style={{ color: AMBER }} />
                              <span className="font-semibold" style={{ color: AMBER }}>
                                {row.elo}
                              </span>
                            </div>
                          ) : (
                            <span style={{ color: isDark ? "rgba(255,255,255,0.65)" : "#374151" }}>
                              {row.elo !== null && row.elo > 0 ? row.elo : row.status === "add" ? "Auto" : "—"}
                            </span>
                          )}
                        </td>

                        {/* Action badge */}
                        <td className="px-3 py-2">
                          {isAdd && (
                            <span
                              className="inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded-md"
                              style={{ background: G_BG, color: G }}
                            >
                              <UserPlus className="w-2.5 h-2.5" /> NEW
                            </span>
                          )}
                          {isUpdate && (
                            <span
                              className="inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded-md"
                              style={{ background: AMBER_BG, color: AMBER }}
                            >
                              <RefreshCw className="w-2.5 h-2.5" /> UPDATE
                            </span>
                          )}
                          {isError && (
                            <span className="flex items-center gap-1" style={{ color: isDark ? "#FCA5A5" : "#DC2626" }}>
                              <AlertCircle className="w-3 h-3 flex-shrink-0" />
                              <span className="min-w-[130px] max-w-[200px] whitespace-normal text-xs">{row.lookupError || row.error}</span>
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Column format hint */}
          <p className="mt-2 text-xs" style={{ color: isDark ? "rgba(255,255,255,0.25)" : "#9CA3AF" }}>
            Columns: <span className="font-mono">name, username</span> · optional <span className="font-mono">elo</span> · comma or tab separated · header optional · existing usernames are updated in place
          </p>
        </div>
      )}

      {/* Bulk upsert button */}
      {actionableRows.length > 0 && (
        <button
          type="button"
          onClick={handleBulkUpsert}
          disabled={importing}
          className="sticky bottom-0 z-10 disabled:opacity-60 min-h-11 w-full flex items-center justify-center gap-2 rounded-xl text-sm font-semibold transition-all duration-200"
          style={{
            padding: "11px 22px",
            background: G,
            color: "#FFFFFF",
            boxShadow: `0 4px 14px ${G_RING}`,
          }}
        >
          {importing ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserPlus className="w-4 h-4" />}
          {importing ? "Importing players…" : addRows.length > 0 && updateRows.length > 0
            ? `Add ${addRows.length} + Update ${updateRows.length} players`
            : addRows.length > 0
            ? `Add ${addRows.length} player${addRows.length !== 1 ? "s" : ""} to Tournament`
            : `Update ${updateRows.length} player${updateRows.length !== 1 ? "s" : ""}`}
          <ChevronRight className="w-4 h-4 ml-auto opacity-60" />
        </button>
      )}

      {/* Empty state */}
      {rows.length === 0 && !rawText && (
        <div className="flex flex-col items-center gap-2 py-4 text-center">
          <FileText className="w-8 h-8" style={{ color: isDark ? "rgba(255,255,255,0.15)" : "#D1D5DB" }} />
          <p className="text-xs" style={{ color: isDark ? "rgba(255,255,255,0.30)" : "#9CA3AF" }}>
            Drop a CSV file or paste player data above.<br />
            <button type="button" onClick={downloadSampleCsv} className="underline" style={{ color: G }}>
              Download the sample template
            </button>{" "}
            to get started.
          </p>
          <p className="text-xs mt-1" style={{ color: isDark ? "rgba(255,255,255,0.20)" : "#C4C4C4" }}>
            Existing players are updated in place — no duplicates created.
          </p>
        </div>
      )}
    </div>
  );
}

// ─── Main Modal ───────────────────────────────────────────────────────────────

interface AddPlayerModalProps {
  open: boolean;
  onClose: () => void;
  onAdd: (player: Player) => void;
  onBulkUpsert?: (payload: BulkUpsertPayload) => void;
  existingPlayers: Pick<Player, "id" | "username" | "name" | "elo">[];
  /** @deprecated use existingPlayers instead */
  existingUsernames?: string[];
  /** Which chess.com rating category to use: "rapid" (default) or "blitz". */
  ratingType?: "rapid" | "blitz";
}

export function AddPlayerModal({
  open,
  onClose,
  onAdd,
  onBulkUpsert,
  existingPlayers,
  existingUsernames,
  ratingType = "rapid",
}: AddPlayerModalProps) {
  const { theme } = useTheme();
  const isDark = theme === "dark";

  // Merge existingPlayers and legacy existingUsernames
  const resolvedExistingPlayers = useMemo<Pick<Player, "id" | "username" | "name" | "elo">[]>(() => [
    ...existingPlayers,
    ...(existingUsernames ?? [])
      .filter((u) => !existingPlayers.some((p) => p.username.toLowerCase() === u.toLowerCase()))
      .map((u) => ({ id: u, username: u, name: u, elo: 0 })),
  ], [existingPlayers, existingUsernames]);
  const resolvedExistingUsernames = resolvedExistingPlayers.map((p) => p.username);

  const [platform, setPlatform] = useState<Platform>("chess.com");
  const [username, setUsername] = useState("");
  const [manualName, setManualName] = useState("");
  const [manualElo, setManualElo] = useState("");
  const [lookupState, setLookupState] = useState<"idle" | "loading" | "found" | "error">("idle");
  const [lookupResult, setLookupResult] = useState<LookupResult | null>(null);
  const [lookupError, setLookupError] = useState("");
  const [justAdded, setJustAdded] = useState<string | null>(null);
  const [addedCount, setAddedCount] = useState(0);

  const [csvBusy, setCsvBusy] = useState(false);
  const csvBusyRef = useRef(false);
  const onCsvBusyChange = useCallback((busy: boolean) => {
    csvBusyRef.current = busy;
    setCsvBusy(busy);
  }, []);
  const requestClose = () => { if (!csvBusyRef.current) onClose(); };

  const inputRef = useRef<HTMLInputElement>(null);
  const eloRef = useRef<HTMLInputElement>(null);

  // ── Reset helpers ─────────────────────────────────────────────────────────

  const resetForm = useCallback(() => {
    setUsername("");
    setManualName("");
    setManualElo("");
    setLookupState("idle");
    setLookupResult(null);
    setLookupError("");
  }, []);

  useEffect(() => {
    if (open) {
      resetForm();
      setJustAdded(null);
      setTimeout(() => inputRef.current?.focus(), 80);
    }
  }, [open, platform]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open) setAddedCount(0);
  }, [open]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === "Escape" && !csvBusyRef.current) onClose(); };
    if (open) window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [open, onClose]);

  // ── Lookup ────────────────────────────────────────────────────────────────

  const handleLookup = useCallback(async () => {
    const u = username.trim();
    if (!u) return;
    if (resolvedExistingUsernames.map((x) => x.toLowerCase()).includes(u.toLowerCase())) {
      setLookupState("error");
      setLookupError("This player is already registered.");
      return;
    }
    setLookupState("loading");
    setLookupResult(null);
    setLookupError("");
    try {
      const result = platform === "chess.com" ? await lookupChessCom(u) : await lookupLichess(u);
      setLookupResult(result);
      setLookupState("found");
    } catch (err) {
      setLookupState("error");
      setLookupError(err instanceof Error ? err.message : "Lookup failed. Check the username.");
    }
  }, [username, platform, resolvedExistingUsernames]);

  // ── Add single player ─────────────────────────────────────────────────────

  const handleAdd = useCallback(() => {
    let player: Player;

    if (platform === "manual") {
      const name = manualName.trim();
      const elo = parseInt(manualElo, 10);
      if (!name) { toast.error("Please enter a player name."); return; }
      if (isNaN(elo) || elo < 100 || elo > 3500) { toast.error("Please enter a valid ELO (100–3500)."); return; }
      player = {
        id: nanoid(), name,
        username: name.toLowerCase().replace(/\s+/g, "_"),
        elo, country: "Unknown",
        wins: 0, draws: 0, losses: 0, points: 0, buchholz: 0, colorHistory: [],
      };
    } else {
      if (lookupState !== "found" || !lookupResult) return;
      if (platform === "chess.com") {
        player = createChessComTournamentPlayer(lookupResult, ratingType);
      } else {
        player = {
          id: nanoid(),
          name: lookupResult.name || lookupResult.username,
          username: lookupResult.username,
          elo: lookupResult.elo,
          platform: "lichess",
          country: lookupResult.country ?? "Unknown",
          title: lookupResult.title as Player["title"],
          wins: 0, draws: 0, losses: 0, points: 0, buchholz: 0, colorHistory: [],
        };
      }
    }

    onAdd(player);
    setAddedCount((c) => c + 1);
    setJustAdded(player.name);
    setTimeout(() => {
      setJustAdded(null);
      resetForm();
      setTimeout(() => inputRef.current?.focus(), 40);
    }, 900);
  }, [platform, manualName, manualElo, lookupState, lookupResult, ratingType, onAdd, resetForm]);

  // ── Bulk upsert (CSV) ─────────────────────────────────────────────────────

  const handleBulkUpsert = useCallback((payload: BulkUpsertPayload) => {
    const { toAdd, toUpdate } = payload;
    toAdd.forEach((p) => onAdd(p));
    if (onBulkUpsert) onBulkUpsert(payload);
    const total = toAdd.length + toUpdate.length;
    setAddedCount((c) => c + total);
    const parts: string[] = [];
    if (toAdd.length > 0) parts.push(`${toAdd.length} player${toAdd.length !== 1 ? "s" : ""} added`);
    if (toUpdate.length > 0) parts.push(`${toUpdate.length} player${toUpdate.length !== 1 ? "s" : ""} updated`);
    if (parts.length > 0) toast.success(parts.join(" · "));
  }, [onAdd, onBulkUpsert]);

  // ── Enter key logic ───────────────────────────────────────────────────────

  const handleUsernameKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    if (lookupState === "found") handleAdd();
    else handleLookup();
  };

  const handleManualNameKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    if (!manualElo.trim()) eloRef.current?.focus();
    else if (canAdd) handleAdd();
  };

  const handleManualEloKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    if (canAdd) handleAdd();
  };

  // ── Derived state ─────────────────────────────────────────────────────────

  const canAdd =
    platform === "manual"
      ? manualName.trim().length > 0 && parseInt(manualElo, 10) >= 100
      : lookupState === "found";

  if (!open) return null;

  const isCsvMode = platform === "csv";

  return createPortal(
    <div
      className="modal-overlay z-[300]"
      style={{ background: "rgba(0,0,0,0.55)", backdropFilter: "blur(4px)" }}
      onClick={(e) => { if (e.target === e.currentTarget) requestClose(); }}
    >
      <div
        className="modal-card rounded-2xl shadow-2xl"
        style={{
          marginTop: isCsvMode ? "1rem" : "max(1rem, 8vh)",
          marginBottom: isCsvMode ? "1rem" : "max(1rem, 8vh)",
          ...(isCsvMode ? { display: "flex", flexDirection: "column", overflow: "hidden", maxHeight: "calc(100dvh - 4rem)" } as const : {}),
          maxWidth: isCsvMode ? 580 : 448,
          background: isDark ? "oklch(0.22 0.06 145)" : "#FFFFFF",
          border: `1px solid ${isDark ? "rgba(255,255,255,0.10)" : "#E5E7EB"}`,
          animation: "modalIn 0.22s cubic-bezier(0.34,1.56,0.64,1) both",
          transition: "max-width 0.25s ease",
        }}
      >
        {/* Header */}
        <div
          className="flex shrink-0 items-center justify-between px-6 py-4 border-b"
          style={{ borderColor: isDark ? "rgba(255,255,255,0.08)" : "#F0F0F0" }}
        >
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-lg flex items-center justify-center" style={{ background: G }}>
              <User className="w-3.5 h-3.5 text-white" />
            </div>
            <div>
              <span
                className="text-sm font-bold"
                style={{ fontFamily: "'Clash Display', sans-serif", color: isDark ? "#FFFFFF" : "#12372A" }}
              >
                {isCsvMode ? "Import Players" : "Add Player"}
              </span>
              {addedCount > 0 && (
                <span
                  className="ml-2 text-xs font-semibold px-1.5 py-0.5 rounded-full"
                  style={{ background: G_BG, color: G }}
                >
                  {addedCount} processed
                </span>
              )}
            </div>
          </div>
          <button
            onClick={requestClose}
            disabled={csvBusy}
            aria-label="Close player import"
            className="w-8 h-8 rounded-full flex items-center justify-center transition-colors"
            style={{ background: isDark ? "rgba(255,255,255,0.06)" : "#F3F4F6", color: isDark ? "rgba(255,255,255,0.55)" : "#6B7280" }}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className={`px-6 py-5 space-y-5 ${isCsvMode ? "min-h-0 flex-1 overflow-y-auto" : ""}`}>
          {/* Platform / mode selector */}
          <div>
            <label
              className="text-xs font-semibold uppercase tracking-widest mb-2 block"
              style={{ color: isDark ? "rgba(255,255,255,0.40)" : "#9CA3AF" }}
            >
              Mode
            </label>
            <div
              className="flex gap-1.5 p-1 rounded-xl"
              style={{ background: isDark ? "rgba(255,255,255,0.04)" : "#F3F4F6" }}
            >
              {(["chess.com", "lichess", "manual", "csv"] as Platform[]).map((p) => (
                <PlatformPill key={p} value={p} active={platform === p} onClick={() => { if (!csvBusyRef.current) setPlatform(p); }} isDark={isDark} disabled={csvBusy} />
              ))}
            </div>
          </div>

          {/* CSV mode */}
          {isCsvMode && (
            <CsvPanel
              isDark={isDark}
              existingPlayers={resolvedExistingPlayers}
              onBulkUpsert={handleBulkUpsert}
              ratingType={ratingType}
              onBusyChange={onCsvBusyChange}
            />
          )}

          {/* Single-add modes */}
          {!isCsvMode && (
            <>
              {/* "Just added" flash banner */}
              {justAdded && (
                <div
                  className="flex items-center gap-2 rounded-xl border px-3 py-2.5 text-sm font-semibold"
                  style={{
                    background: isDark ? G_BG : "#F0FDF4",
                    border: `1.5px solid ${isDark ? "rgba(77,105,64,0.35)" : "#BBF7D0"}`,
                    color: G,
                    animation: "fadeInUp 0.18s ease both",
                  }}
                >
                  <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
                  <span className="truncate">{justAdded} added!</span>
                  <span className="ml-auto text-xs opacity-60 flex-shrink-0">Type next player ↵</span>
                </div>
              )}

              {/* Username lookup (chess.com / lichess) */}
              {platform !== "manual" && (
                <div>
                  <label
                    className="text-xs font-semibold uppercase tracking-widest mb-2 block"
                    style={{ color: isDark ? "rgba(255,255,255,0.40)" : "#9CA3AF" }}
                  >
                    {platform === "chess.com" ? "chess.com Username" : "Lichess Username"}
                  </label>
                  <div className="flex gap-2">
                    <div className="relative flex-1">
                      <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 pointer-events-none" style={{ color: isDark ? "rgba(255,255,255,0.30)" : "#9CA3AF" }} />
                      <input
                        aria-label="Username lookup"
                        ref={inputRef}
                        type="text"
                        value={username}
                        onChange={(e) => { setUsername(e.target.value); setLookupState("idle"); setLookupResult(null); }}
                        onKeyDown={handleUsernameKeyDown}
                        placeholder={platform === "chess.com" ? "e.g. hikaru" : "e.g. DrNykterstein"}
                        className="w-full rounded-xl border outline-none transition-all duration-200"
                        style={{
                          padding: "10px 14px 10px 38px", fontSize: 14,
                          background: isDark ? "oklch(0.25 0.07 145)" : "#FAFAFA",
                          border: `1.5px solid ${isDark ? "rgba(255,255,255,0.12)" : "#D1D5DB"}`,
                          color: isDark ? "#FFFFFF" : "#12372A",
                        }}
                        onFocus={(e) => { e.target.style.borderColor = G; e.target.style.boxShadow = `0 0 0 3px ${G_RING}`; }}
                        onBlur={(e) => { e.target.style.borderColor = isDark ? "rgba(255,255,255,0.12)" : "#D1D5DB"; e.target.style.boxShadow = "none"; }}
                      />
                    </div>
                    <button
                      type="button"
                      onClick={lookupState === "found" ? handleAdd : handleLookup}
                      disabled={!username.trim() || lookupState === "loading"}
                      className="flex items-center gap-1.5 rounded-xl text-sm font-semibold transition-all duration-200 flex-shrink-0"
                      style={{
                        padding: "10px 18px",
                        background: username.trim() ? G : isDark ? "rgba(255,255,255,0.08)" : "#FBFADA",
                        color: username.trim() ? "#FFFFFF" : isDark ? "rgba(255,255,255,0.25)" : "#9CA3AF",
                        cursor: username.trim() ? "pointer" : "not-allowed",
                      }}
                    >
                      {lookupState === "loading" ? <Loader2 className="w-4 h-4 animate-spin" /> : lookupState === "found" ? <><UserPlus className="w-4 h-4" /> Add</> : "Look up"}
                    </button>
                  </div>

                  {lookupState === "found" && lookupResult && (
                    <div
                      className="mt-3 flex items-center gap-3 rounded-xl border p-3"
                      style={{ background: isDark ? G_BG : "#F0FDF4", border: `1.5px solid ${isDark ? "rgba(77,105,64,0.35)" : "#BBF7D0"}`, animation: "fadeInUp 0.2s ease both" }}
                    >
                      {lookupResult.avatar ? (
                        <img src={toProxiedAvatarUrl(lookupResult.avatar) ?? undefined} alt={lookupResult.name} className="w-10 h-10 rounded-full object-cover flex-shrink-0" crossOrigin="anonymous" />
                      ) : (
                        <div className="w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0 text-sm font-bold text-white" style={{ background: G }}>
                          {(lookupResult.name || lookupResult.username)[0]?.toUpperCase()}
                        </div>
                      )}
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold truncate" style={{ color: isDark ? "#FFFFFF" : "#12372A" }}>
                          {lookupResult.title && <span className="text-amber-500 mr-1">{lookupResult.title}</span>}
                          {lookupResult.name || lookupResult.username}
                        </p>
                        <p className="text-xs" style={{ color: isDark ? "rgba(255,255,255,0.50)" : "#6B7280" }}>
                          @{lookupResult.username}
                          {lookupResult.country && ` · ${lookupResult.country}`}
                        </p>
                        {/* Show both Rapid and Blitz ratings for chess.com players */}
                        {platform === "chess.com" && (lookupResult.rapid || lookupResult.blitz) ? (
                          <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                            {lookupResult.rapid ? (
                              <span
                                className="inline-flex items-center gap-1 text-[11px] font-semibold px-1.5 py-0.5 rounded-md"
                                style={{
                                  background: ratingType === "rapid"
                                    ? (isDark ? "rgba(77,105,64,0.30)" : "rgba(77,105,64,0.12)")
                                    : (isDark ? "rgba(255,255,255,0.08)" : "#F3F4F6"),
                                  color: ratingType === "rapid" ? G : isDark ? "rgba(255,255,255,0.50)" : "#6B7280",
                                  border: ratingType === "rapid" ? `1px solid ${isDark ? "rgba(77,105,64,0.40)" : "rgba(77,105,64,0.25)"}` : "1px solid transparent",
                                }}
                              >
                                Rapid {lookupResult.rapid}
                              </span>
                            ) : null}
                            {lookupResult.blitz ? (
                              <span
                                className="inline-flex items-center gap-1 text-[11px] font-semibold px-1.5 py-0.5 rounded-md"
                                style={{
                                  background: ratingType === "blitz"
                                    ? (isDark ? "rgba(77,105,64,0.30)" : "rgba(77,105,64,0.12)")
                                    : (isDark ? "rgba(255,255,255,0.08)" : "#F3F4F6"),
                                  color: ratingType === "blitz" ? G : isDark ? "rgba(255,255,255,0.50)" : "#6B7280",
                                  border: ratingType === "blitz" ? `1px solid ${isDark ? "rgba(77,105,64,0.40)" : "rgba(77,105,64,0.25)"}` : "1px solid transparent",
                                }}
                              >
                                Blitz {lookupResult.blitz}
                              </span>
                            ) : null}
                            <span className="text-[10px]" style={{ color: isDark ? "rgba(255,255,255,0.30)" : "#9CA3AF" }}>
                              Using {ratingType === "blitz" ? "Blitz" : "Rapid"} for pairings
                            </span>
                          </div>
                        ) : (
                          <p className="text-xs" style={{ color: isDark ? "rgba(255,255,255,0.50)" : "#6B7280" }}>
                            ELO {lookupResult.elo}
                          </p>
                        )}
                      </div>
                      <CheckCircle2 className="w-5 h-5 flex-shrink-0" style={{ color: G }} />
                    </div>
                  )}

                  {lookupState === "error" && (
                    <div
                      className="mt-3 flex items-center gap-2 rounded-xl border p-3 text-sm"
                      style={{ background: isDark ? "rgba(239,68,68,0.10)" : "#FEF2F2", border: `1.5px solid ${isDark ? "rgba(239,68,68,0.25)" : "#FECACA"}`, color: isDark ? "#FCA5A5" : "#DC2626", animation: "fadeInUp 0.2s ease both" }}
                    >
                      <AlertCircle className="w-4 h-4 flex-shrink-0" />
                      {lookupError}
                    </div>
                  )}

                  {lookupState === "found" && !justAdded && (
                    <p className="mt-2 text-xs text-center" style={{ color: isDark ? "rgba(255,255,255,0.30)" : "#9CA3AF" }}>
                      Press <kbd className="px-1 py-0.5 rounded text-[10px] font-mono" style={{ background: isDark ? "rgba(255,255,255,0.08)" : "#F3F4F6" }}>Enter</kbd> to add · then type the next player
                    </p>
                  )}
                </div>
              )}

              {/* Manual entry */}
              {platform === "manual" && (
                <div className="space-y-4">
                  <div>
                    <label className="text-xs font-semibold uppercase tracking-widest mb-2 block" style={{ color: isDark ? "rgba(255,255,255,0.40)" : "#9CA3AF" }}>
                      Full Name
                    </label>
                    <input
                      aria-label="Full Name"
                      ref={inputRef}
                      type="text"
                      value={manualName}
                      onChange={(e) => setManualName(e.target.value)}
                      onKeyDown={handleManualNameKeyDown}
                      placeholder="e.g. Magnus Carlsen"
                      className="w-full rounded-xl border outline-none transition-all duration-200"
                      style={{ padding: "10px 14px", fontSize: 14, background: isDark ? "oklch(0.25 0.07 145)" : "#FAFAFA", border: `1.5px solid ${isDark ? "rgba(255,255,255,0.12)" : "#D1D5DB"}`, color: isDark ? "#FFFFFF" : "#12372A" }}
                      onFocus={(e) => { e.target.style.borderColor = G; e.target.style.boxShadow = `0 0 0 3px ${G_RING}`; }}
                      onBlur={(e) => { e.target.style.borderColor = isDark ? "rgba(255,255,255,0.12)" : "#D1D5DB"; e.target.style.boxShadow = "none"; }}
                    />
                  </div>
                  <div>
                    <label className="text-xs font-semibold uppercase tracking-widest mb-2 block" style={{ color: isDark ? "rgba(255,255,255,0.40)" : "#9CA3AF" }}>
                      ELO Rating
                    </label>
                    <input
                      aria-label="ELO Rating"
                      ref={eloRef}
                      type="number"
                      value={manualElo}
                      onChange={(e) => setManualElo(e.target.value)}
                      onKeyDown={handleManualEloKeyDown}
                      placeholder="e.g. 1500"
                      min={100} max={3500}
                      className="w-full rounded-xl border outline-none transition-all duration-200"
                      style={{ padding: "10px 14px", fontSize: 14, background: isDark ? "oklch(0.25 0.07 145)" : "#FAFAFA", border: `1.5px solid ${isDark ? "rgba(255,255,255,0.12)" : "#D1D5DB"}`, color: isDark ? "#FFFFFF" : "#12372A" }}
                      onFocus={(e) => { e.target.style.borderColor = G; e.target.style.boxShadow = `0 0 0 3px ${G_RING}`; }}
                      onBlur={(e) => { e.target.style.borderColor = isDark ? "rgba(255,255,255,0.12)" : "#D1D5DB"; e.target.style.boxShadow = "none"; }}
                    />
                  </div>
                  {canAdd && !justAdded && (
                    <p className="text-xs text-center" style={{ color: isDark ? "rgba(255,255,255,0.30)" : "#9CA3AF" }}>
                      Press <kbd className="px-1 py-0.5 rounded text-[10px] font-mono" style={{ background: isDark ? "rgba(255,255,255,0.08)" : "#F3F4F6" }}>Enter</kbd> to add · then type the next player
                    </p>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer — hidden in CSV mode (action is inline) */}
        {!isCsvMode && (
          <div
            className="flex items-center justify-between px-6 py-4 border-t"
            style={{ borderColor: isDark ? "rgba(255,255,255,0.08)" : "#F0F0F0" }}
          >
            <button
              type="button"
              onClick={requestClose}
            disabled={csvBusy}
              className="text-sm font-medium px-4 py-2 rounded-xl transition-colors"
              style={{ color: isDark ? "rgba(255,255,255,0.55)" : "#6B7280" }}
              onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.background = isDark ? "rgba(255,255,255,0.06)" : "#F3F4F6"; }}
              onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.background = "transparent"; }}
            >
              {addedCount > 0 ? `Done (${addedCount} added)` : "Cancel"}
            </button>
            <button
              type="button"
              onClick={handleAdd}
              disabled={!canAdd}
              className="flex items-center gap-2 text-sm font-semibold rounded-xl transition-all duration-200"
              style={{
                padding: "10px 22px",
                background: canAdd ? G : isDark ? "rgba(255,255,255,0.08)" : "#FBFADA",
                color: canAdd ? "#FFFFFF" : isDark ? "rgba(255,255,255,0.25)" : "#9CA3AF",
                cursor: canAdd ? "pointer" : "not-allowed",
                boxShadow: canAdd ? `0 4px 14px ${G_RING}` : "none",
              }}
            >
              <UserPlus className="w-4 h-4" />
              Add to Tournament
            </button>
          </div>
        )}

        {/* CSV mode footer */}
        {isCsvMode && (
          <div
            className="flex shrink-0 items-center justify-end px-6 py-4 border-t"
            style={{ borderColor: isDark ? "rgba(255,255,255,0.08)" : "#F0F0F0" }}
          >
            <button
              type="button"
              onClick={requestClose}
              disabled={csvBusy}
              className="text-sm font-medium px-4 py-2 rounded-xl transition-colors"
              style={{ color: isDark ? "rgba(255,255,255,0.55)" : "#6B7280" }}
              onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.background = isDark ? "rgba(255,255,255,0.06)" : "#F3F4F6"; }}
              onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.background = "transparent"; }}
            >
              {addedCount > 0 ? `Done (${addedCount} processed)` : "Close"}
            </button>
          </div>
        )}
      </div>

      <style>{`
        @keyframes modalIn {
          from { opacity: 0; transform: scale(0.94) translateY(12px); }
          to   { opacity: 1; transform: scale(1) translateY(0); }
        }
        @keyframes fadeInUp {
          from { opacity: 0; transform: translateY(6px); }
          to   { opacity: 1; transform: translateY(0); }
        }
      `}</style>
    </div>,
    document.body
  );
}
