import { getTableName, type SQL } from "drizzle-orm";
import { MySqlDialect } from "drizzle-orm/mysql-core";
import { tournamentPlayers, tournamentState, userTournaments } from "../../shared/schema.js";

type Row = Record<string, unknown>;
const dialect = new MySqlDialect();
const snake = (name: string) => name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
function matches(row: Row, where?: SQL): boolean {
  if (!where) return true;
  const query = dialect.sqlToQuery(where);
  const clauses = Array.from(query.sql.matchAll(/(?:lower\()?`[^`]+`\.`([^`]+)`\)?\s*=\s*(?:lower\()?\?/g));
  const checks = clauses.map((clause, index) => {
    const key = Object.keys(row).find((name) => snake(name) === clause[1]);
    const actual = row[key ?? ""];
    const expected = query.params[index];
    return query.sql.toLowerCase().includes("lower(") ? String(actual).toLowerCase() === String(expected).toLowerCase() : actual === expected;
  });
  return query.sql.includes(" or ") ? checks.some(Boolean) : checks.every(Boolean);
}

export function tournamentMemoryDb() {
  let tables = new Map<string, Row[]>([
    [getTableName(tournamentState), []], [getTableName(userTournaments), []], [getTableName(tournamentPlayers), []],
  ]);
  const lockLog: string[] = [];
  let mutex: Promise<void> = Promise.resolve();
  const rows = (table: Parameters<typeof getTableName>[0]) => {
    const name = getTableName(table);
    if (!tables.has(name)) tables.set(name, []);
    return tables.get(name)!;
  };
  const db = {
    select: () => {
      let table: Parameters<typeof getTableName>[0];
      let condition: SQL | undefined;
      let take = Infinity;
      const result = () => structuredClone(rows(table).filter((row) => matches(row, condition)).slice(0, take));
      const builder = {
        from: (value: typeof table) => { table = value; return builder; },
        where: (value: SQL) => { condition = value; return builder; },
        limit: (value: number) => { take = value; return builder; },
        orderBy: () => builder,
        for: () => builder,
        then: (resolve: (value: Row[]) => unknown, reject: (reason: unknown) => unknown) => Promise.resolve().then(result).then(resolve, reject),
      };
      return builder;
    },
    insert: (table: Parameters<typeof getTableName>[0]) => ({ values: (value: Row) => {
      let duplicateNoop = false;
      const builder = {
        onDuplicateKeyUpdate: () => { duplicateNoop = true; return builder; },
        then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => Promise.resolve().then(() => {
          const existing = rows(table);
          const name = getTableName(table);
          const collision = existing.find((row) => name === "tournament_state" ? row.tournamentId === value.tournamentId
            : name === "tournament_players" ? row.tournamentId === value.tournamentId && row.username === value.username : row.id === value.id);
          if (collision) {
            if (duplicateNoop) return [{ affectedRows: 0 }];
            throw new Error("duplicate key");
          }
          existing.push({ createdAt: new Date(), joinedAt: new Date(), updatedAt: new Date(), revision: 0, ...structuredClone(value) });
          return [{ affectedRows: 1 }];
        }).then(resolve, reject),
      };
      return builder;
    } }),
    update: (table: Parameters<typeof getTableName>[0]) => ({ set: (patch: Row) => ({ where: async (condition: SQL) => {
      let count = 0;
      for (const row of rows(table)) if (matches(row, condition)) { Object.assign(row, structuredClone(patch)); count++; }
      return [{ affectedRows: count }];
    } }) }),
    delete: (table: Parameters<typeof getTableName>[0]) => ({ where: async (condition: SQL) => {
      const remaining = rows(table).filter((row) => !matches(row, condition));
      tables.set(getTableName(table), remaining);
      return [{ affectedRows: 1 }];
    } }),
    execute: async (statement: SQL) => { lockLog.push(dialect.sqlToQuery(statement).sql); return []; },

  };
  const transaction = async <T>(callback: (tx: typeof db) => Promise<T>): Promise<T> => {
      const prior = mutex;
      let unlock!: () => void;
      mutex = new Promise<void>((resolve) => { unlock = resolve; });
      await prior;
      const snapshot = structuredClone(tables);
      try { return await callback(db); }
      catch (error) { tables = snapshot; throw error; }
      finally { unlock(); }
    };
  return { db: { ...db, transaction }, rows, lockLog };
}
