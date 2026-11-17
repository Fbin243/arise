import type { Engine } from "./engine.js";
import { HttpError } from "./registry-store.js";
import { nextRuns, type Scheduler } from "./scheduler.js";
import { scheduledTriggers } from "./triggers.js";

export const GROUPS = ["day", "bot", "model", "pipeline", "step"] as const;
export type GroupBy = (typeof GROUPS)[number];

const GROUP_SQL: Record<GroupBy, string> = {
  day: "strftime('%Y-%m-%d', c.created_at / 1000, 'unixepoch', 'localtime')",
  bot: "c.agent",
  model: "COALESCE(c.model, 'unknown')",
  pipeline: "q.pipeline",
  step: "COALESCE(c.step, 'unknown')",
};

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

interface Row {
  key: string;
  usd: number;
  tokens: number;
  runs: number;
}

export function analytics(engine: Engine, q: { from?: string; to?: string; groupBy?: string; repo?: string }) {
  const to = parseTime(q.to, Date.now());
  const from = parseTime(q.from, to - 30 * 86400000);
  const groupBy = q.groupBy ?? "day";
  if (!isGroup(groupBy)) throw new HttpError(400, `groupBy must be one of ${GROUPS.join(", ")}`);
  const repo = q.repo === undefined || q.repo === "" ? null : engine.repoByRef(q.repo).id;
  const rows = engine.store.db
    .prepare(
      `SELECT ${GROUP_SQL[groupBy]} AS key, SUM(c.usd) AS usd, SUM(c.tokens) AS tokens, COUNT(*) AS runs
       FROM costs c JOIN quests q ON q.id = c.quest_id
       WHERE c.created_at >= ? AND c.created_at <= ? AND (? IS NULL OR q.repo_id = ?)
       GROUP BY key ORDER BY ${groupBy === "day" ? "key" : "usd DESC"}`,
    )
    .all(from, to, repo, repo) as Row[];
  const total = rows.reduce((a, r) => ({ usd: a.usd + r.usd, tokens: a.tokens + r.tokens, runs: a.runs + r.runs }), {
    usd: 0,
    tokens: 0,
    runs: 0,
  });
  return { from, to, groupBy, rows, total };
}

interface SessionRow {
  sessionId: string;
  questId: string;
  questTitle: string;
  repoId: string;
  pipeline: string;
  step: string | null;
  bot: string | null;
  model: string | null;
  runs: number;
  usd: number;
  tokens: number;
  firstAt: number;
  lastAt: number;
}

export function sessions(engine: Engine, q: { q?: string; questId?: string; repo?: string; limit?: string }): SessionRow[] {
  const limit = Math.min(Math.max(Number(q.limit ?? 200) || 200, 1), 1000);
  const repo = q.repo === undefined || q.repo === "" ? null : engine.repoByRef(q.repo).id;
  const questId = q.questId === undefined || q.questId === "" ? null : q.questId;
  const rows = engine.store.db
    .prepare(
      `SELECT c.session_id AS sessionId, c.quest_id AS questId, q.title AS questTitle, q.repo_id AS repoId, q.pipeline AS pipeline,
              MAX(c.step) AS step, MAX(c.agent) AS bot, MAX(c.model) AS model, COUNT(*) AS runs, SUM(c.usd) AS usd,
              SUM(c.tokens) AS tokens, MIN(c.created_at) AS firstAt, MAX(c.created_at) AS lastAt
       FROM costs c JOIN quests q ON q.id = c.quest_id
       WHERE c.session_id IS NOT NULL AND (? IS NULL OR q.repo_id = ?) AND (? IS NULL OR q.id = ?)
       GROUP BY c.session_id`,
    )
    .all(repo, repo, questId, questId) as SessionRow[];
  const seen = new Set(rows.map((r) => r.sessionId));
  for (const quest of engine.store.quests()) {
    if ((repo !== null && quest.repo_id !== repo) || (questId !== null && quest.id !== questId)) continue;
    for (const [sid, step] of [
      [quest.session_id, null],
      [quest.plan_session_id, "plan"],
    ] as const) {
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

export function schedules(engine: Engine, scheduler: Scheduler | undefined, now = Date.now()) {
  return scheduledTriggers(engine).map((st) => ({
    key: st.key,
    repoId: st.repoId,
    repoName: st.repoName,
    triggerId: st.trigger.id,
    source: st.source,
    pipeline: st.trigger.pipeline,
    cron: st.trigger.cron ?? "",
    timezone: st.trigger.timezone ?? null,
    prompt: st.trigger.prompt,
    enabled: st.trigger.enabled,
    nextRuns: nextRuns(st.trigger, 5, now),
    lastRun: scheduler?.lastRun.get(st.key) ?? null,
  }));
}
