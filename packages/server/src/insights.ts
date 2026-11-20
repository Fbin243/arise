import type { Engine } from "./engine.js";
import { COST_GROUPS, type CostGroup, type CostGroupRow, type CostSessionRow } from "@arise/core";
import { HttpError } from "./registry-store.js";

export const GROUPS = COST_GROUPS;
export type GroupBy = CostGroup;

function isGroup(v: string): v is GroupBy {
  return (GROUPS as readonly string[]).includes(v);
}

export function parseTime(v: string | undefined, fallback: number): number {
  if (v === undefined || v === "") return fallback;
  const n = Number(v);
  if (Number.isFinite(n)) return n;
  const d = Date.parse(v);
  if (Number.isNaN(d)) throw new HttpError(400, `bad time ${v}`);
  return d;
}

export function analytics(
  engine: Engine,
  q: { from?: string | undefined; to?: string | undefined; groupBy?: string | undefined; repo?: string | undefined },
) {
  const to = parseTime(q.to, Date.now());
  const from = parseTime(q.from, to - 30 * 86400000);
  const groupBy = q.groupBy ?? "day";
  if (!isGroup(groupBy)) throw new HttpError(400, `groupBy must be one of ${GROUPS.join(", ")}`);
  const repo = q.repo === undefined || q.repo === "" ? null : engine.repoByRef(q.repo).id;
  const rows: CostGroupRow[] = engine.store.costs.grouped({ from, to, groupBy, repoId: repo });
  const total = rows.reduce((a, r) => ({ usd: a.usd + r.usd, tokens: a.tokens + r.tokens, runs: a.runs + r.runs }), {
    usd: 0,
    tokens: 0,
    runs: 0,
  });
  return { from, to, groupBy, rows, total };
}

type SessionRow = CostSessionRow;

export function sessions(
  engine: Engine,
  q: { q?: string | undefined; questId?: string | undefined; repo?: string | undefined; limit?: string | undefined },
): SessionRow[] {
  const limit = Math.min(Math.max(Number(q.limit ?? 200) || 200, 1), 1000);
  const repo = q.repo === undefined || q.repo === "" ? null : engine.repoByRef(q.repo).id;
  const questId = q.questId === undefined || q.questId === "" ? null : q.questId;
  const rows = engine.store.costs.sessionRows({ repoId: repo, questId });
  const seen = new Set(rows.map((r) => r.sessionId));
  for (const quest of engine.store.quests.all()) {
    if ((repo !== null && quest.repo_id !== repo) || (questId !== null && quest.id !== questId)) continue;
    const named = engine.store.stepState.sessions(quest.id).map((s): [string, string | null] => [s.sessionId, s.name]);
    const known: [string | null, string | null][] = [[quest.session_id, null], ...named];
    for (const [sid, step] of known) {
      if (sid === null || seen.has(sid)) continue;
      seen.add(sid);
      rows.push({
        sessionId: sid,
        questId: quest.id,
        questTitle: quest.title,
        repoId: quest.repo_id,
        pipeline: quest.pipeline,
        step,
        bot: null,
        model: null,
        runs: 0,
        usd: 0,
        tokens: 0,
        firstAt: quest.created_at,
        lastAt: quest.updated_at,
      });
    }
  }
  const needle = (q.q ?? "").trim().toLowerCase();
  const hit = (r: SessionRow) =>
    needle === "" ||
    [r.sessionId, r.questId, r.questTitle, r.step ?? "", r.bot ?? "", r.model ?? "", r.pipeline].some((s) =>
      s.toLowerCase().includes(needle),
    );
  return rows
    .filter(hit)
    .sort((a, b) => b.lastAt - a.lastAt)
    .slice(0, limit);
}
