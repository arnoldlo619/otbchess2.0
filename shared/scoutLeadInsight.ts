import { Chess } from "chess.js";
import type { Color, ForecastBranch, ScoutAction, ScoutReportV3 } from "./prepTypes.js";

export interface ScoutLeadInsight {
  id: string;
  statement: string;
  actionLabel: string;
  opponentColor: Color;
  playerColor: Color;
  path: string[];
  count: number;
  denominator: number;
  sparse: boolean;
}

function notation(path: string[]): string {
  return path.map((san, index) => `${Math.floor(index / 2) + 1}${index % 2 ? "..." : "."}${san}`).join(" ");
}

/** Exact game counts come from each position's parent, never the whole report. */
export function scoutLeadInsights(report: ScoutReportV3): ScoutLeadInsight[] {
  const candidates: ScoutLeadInsight[] = [];
  for (const color of ["white", "black"] as const) {
    const record = report.opponent.record[color];
    const colorGames = record.w + record.d + record.l;
    const visit = (branches: ForecastBranch[], path: string[], parentCount: number) => {
      for (const branch of branches) {
        const nextPath = [...path, branch.moveSan];
        if (nextPath.length > 4) continue;
        const chess = new Chess();
        try {
          for (const san of path) chess.move(san);
          const mover: Color = chess.turn() === "w" ? "white" : "black";
          chess.move(branch.moveSan);
          // Position-tree actors are checked against legal replay, not inferred from a label.
          const denominator = path.length === 0 ? colorGames : (branch.parentGames ?? parentCount);
          if (mover === color && Number.isInteger(branch.count) && Number.isInteger(denominator) && branch.count > 0 && denominator >= branch.count) {
            const move = `${Math.ceil(nextPath.length / 2)}${mover === "black" ? "..." : "."}${branch.moveSan}`;
            const username = report.opponent.username;
            const sample = `${branch.count} of ${denominator} games`;
            const statement = path.length === 0
              ? `As White, ${username} opened ${move} in ${sample}.`
              : path.length === 1
                ? `When ${username} faced ${notation(path)} as Black, they replied ${move} in ${sample}.`
                : `After ${notation(path)}, ${username} played ${move} as ${color === "white" ? "White" : "Black"} in ${sample} reaching that position.`;
            candidates.push({
              id: `${color}:${nextPath.join(" ")}`,
              statement,
              actionLabel: `Practice after ${move}`,
              opponentColor: color,
              playerColor: color === "white" ? "black" : "white",
              path: nextPath,
              count: branch.count,
              denominator,
              sparse: branch.count < 6,
            });
          }
          visit(branch.children ?? [], nextPath, branch.count);
        } catch { /* Corrupt or unsupported paths never become playable advice. */ }
      }
    };
    visit(report.openingForecast[color], [], colorGames);
  }
  // Prefer well-supported opening replies, then first moves. Deep sparse lines
  // cannot displace a clear early tendency supported by six or more games.
  const priority = (candidate: ScoutLeadInsight) => candidate.path.length === 2 ? 2 : candidate.path.length === 1 ? 1 : 0;
  return candidates.sort((a, b) =>
    Number(a.sparse) - Number(b.sparse)
    || priority(b) - priority(a)
    || b.count / b.denominator - a.count / a.denominator
    || b.count - a.count
    || a.path.length - b.path.length
    || a.id.localeCompare(b.id),
  );
}

/** Only preserve extra cards that add a different task, not another copy of the lead line. */
export function distinctScoutTasks(actions: ScoutAction[], lead?: ScoutLeadInsight): ScoutAction[] {
  const seen = new Set<string>();
  return actions.filter(action => {
    if (action.type === "expect" || action.kind === "opening_tendency" || action.kind === "response_pattern") return false;
    if (action.evidence.relevantGames < 3 || !action.action.legalLine?.length) return false;
    const path = action.action.legalLine;
    const key = `${action.colorPerspective}:${path.join(" ")}`;
    if (seen.has(key)) return false;
    if (lead && action.colorPerspective === lead.playerColor && path.slice(0, Math.min(path.length, lead.path.length)).every((move, index) => move === lead.path[index])) return false;
    seen.add(key);
    return true;
  }).slice(0, 2);
}
