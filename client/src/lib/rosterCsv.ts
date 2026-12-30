import Papa from "papaparse";
import type { Player } from "./tournamentData";

export type ExistingRosterPlayer = Pick<Player, "id" | "username" | "name" | "elo">;

export interface RosterCsvRow {
  rowNum: number;
  name: string;
  username: string;
  elo: number | null;
  eloInput: string;
  status: "add" | "update" | "error";
  error: string | null;
  existing?: Pick<Player, "id" | "name" | "elo">;
  lookupError?: string;
}

const NAME_HEADERS = ["name", "player", "fullname", "full name"];
const USERNAME_HEADERS = ["username", "user", "handle", "id"];
const ELO_HEADERS = ["elo", "rating", "rank"];

/** Parse CSV/TSV without treating an omitted optional ELO as invalid data. */
export function parseRosterCsv(raw: string, existingPlayers: ExistingRosterPlayer[]): RosterCsvRow[] {
  if (!raw.trim()) return [];
  const parsed = Papa.parse<string[]>(raw.replace(/^\uFEFF/, ""), {
    skipEmptyLines: "greedy",
    delimitersToGuess: [",", "\t"],
    transform: (value: string) => value.trim(),
  });
  const parseError = parsed.errors.find((error) => error.code !== "UndetectableDelimiter");
  if (parseError) throw new Error(`Invalid CSV: ${parseError.message}`);
  if (!parsed.data.length) return [];

  const first = parsed.data[0].map((value) => value.toLowerCase());
  const hasHeader = first.some((value) => [...NAME_HEADERS, ...USERNAME_HEADERS, ...ELO_HEADERS].includes(value));
  const nameIdx = hasHeader ? first.findIndex((value) => NAME_HEADERS.includes(value)) : 0;
  const usernameIdx = hasHeader ? first.findIndex((value) => USERNAME_HEADERS.includes(value)) : 1;
  const eloIdx = hasHeader ? first.findIndex((value) => ELO_HEADERS.includes(value)) : 2;
  const existingMap = new Map(existingPlayers.map((player) => [player.username.trim().toLowerCase(), player]));
  const seen = new Set<string>();
  const start = hasHeader ? 1 : 0;

  return parsed.data.slice(start).map((cells, index) => {
    const name = cells[nameIdx]?.trim() ?? "";
    const username = cells[usernameIdx]?.trim().toLowerCase() ?? "";
    const eloInput = cells[eloIdx]?.trim() ?? "";
    const suppliedElo = eloInput ? Number(eloInput) : null;
    const existing = existingMap.get(username);
    let error: string | null = null;
    if (!name) error = "Missing name";
    else if (!username) error = "Missing username";
    else if (/\s/.test(username)) error = "Username cannot contain spaces";
    else if (eloInput && (!/^\d+$/.test(eloInput) || !Number.isSafeInteger(suppliedElo))) error = "ELO must be a whole number";
    else if (suppliedElo !== null && (suppliedElo < 100 || suppliedElo > 3500)) error = "ELO must be between 100 and 3500";
    else if (seen.has(username)) error = "Duplicate in CSV";
    if (!error) seen.add(username);
    return {
      rowNum: start + index + 1,
      name,
      username,
      eloInput,
      elo: eloInput ? suppliedElo : existing?.elo ?? null,
      status: error ? "error" : existing ? "update" : "add",
      error,
      ...(existing ? { existing: { id: existing.id, name: existing.name, elo: existing.elo } } : {}),
    };
  });
}

/** Keep the editable source consistent with the unprocessed preview after a partial import. */
export function serializeRosterCsv(rows: RosterCsvRow[]): string {
  if (!rows.length) return "";
  return Papa.unparse({
    fields: ["name", "username", "elo"],
    data: rows.map((row) => [row.name, row.username, row.eloInput]),
  });
}
