import type { Execution } from "./execution-timeline";
import type { QuestStep, TranscriptEntry } from "./api";
import type { TranscriptTurn } from "./transcript";

export interface SessionSegment extends TranscriptTurn {
  runs: Execution[];
  parts: string[];
  prompts: number;
  jobs: number;
}

interface Draft {
  first: TranscriptTurn;
  turns: TranscriptTurn[];
  runs: Execution[];
  last: number;
}

type StepSessions = ReadonlyMap<string, readonly string[]>;

function uses(run: Execution, turn: TranscriptTurn, sessions: StepSessions): boolean {
  const known = sessions.get(run.stepId) ?? [];
  return known.length > 0 ? known.includes(turn.session.sessionId) : run.agent === turn.session.agent;
}

function containing(runs: readonly Execution[], turn: TranscriptTurn, sessions: StepSessions): Execution[] {
  return runs.filter((run) => run.isAgent && turn.started >= run.started && (run.ended === null || turn.started < run.ended) && uses(run, turn, sessions));
}

function interrupted(runs: readonly Execution[], stepId: string | null, from: number, to: number): boolean {
  return runs.some((run) => run.stepId !== stepId && run.started >= from && run.started <= to);
}

function owner(draft: Draft | undefined, candidates: readonly Execution[]): Execution | undefined {
  const last = draft?.runs.at(-1);
  if (last && candidates.includes(last)) return last;
  return candidates.length === 1 ? candidates[0] : undefined;
}

function splits(draft: Draft, run: Execution | undefined, turn: TranscriptTurn, runs: readonly Execution[]): boolean {
  const last = draft.runs.at(-1);
  if (run === undefined) return interrupted(runs, last?.stepId ?? null, Math.max(draft.last, last?.ended ?? 0), turn.started);
  if (last === undefined) return true;
  if (run === last) return false;
  if (run.stepId !== last.stepId) return true;
  return interrupted(runs, run.stepId, last.ended ?? draft.last, run.started);
}

function lastTs(turn: TranscriptTurn): number {
  return turn.entries.at(-1)?.ts ?? turn.started;
}

function drafts(turns: readonly TranscriptTurn[], runs: readonly Execution[], sessions: StepSessions): Draft[] {
  const result: Draft[] = [];
  for (const turn of turns) {
    const current = result.at(-1);
    const run = owner(current, containing(runs, turn, sessions));
    if (current && !splits(current, run, turn, runs)) {
      current.turns.push(turn);
      if (run && current.runs.at(-1) !== run) current.runs.push(run);
      current.last = Math.max(current.last, lastTs(turn));
      continue;
    }
    result.push({ first: turn, turns: [turn], runs: run ? [run] : [], last: lastTs(turn) });
  }
  return result;
}

function segment(draft: Draft, index: number): SessionSegment {
  const entries: TranscriptEntry[] = draft.turns.flatMap((turn) => turn.entries);
  return {
    ...draft.first,
    turnNumber: index + 1,
    entries,
    runs: draft.runs,
    parts: draft.turns.map((turn) => turn.id),
    prompts: draft.turns.filter((turn) => turn.entries[0]?.kind === "prompt").length,
    jobs: draft.turns.filter((turn) => turn.trigger.kind === "background").length,
  };
}

export function sessionSegments(turns: readonly TranscriptTurn[], runs: readonly Execution[], steps: readonly Pick<QuestStep, "id" | "sessionIds">[] = []): SessionSegment[] {
  const known = new Map(steps.map((step) => [step.id, step.sessionIds]));
  const sessions = new Map<string, TranscriptTurn[]>();
  for (const turn of turns) {
    const list = sessions.get(turn.session.sessionId);
    if (list) list.push(turn);
    else sessions.set(turn.session.sessionId, [turn]);
  }
  return [...sessions.values()]
    .flatMap((list) => drafts([...list].sort((a, b) => a.started - b.started || a.turnNumber - b.turnNumber), runs, known).map(segment))
    .sort((a, b) => a.started - b.started || a.sessionNumber - b.sessionNumber || a.turnNumber - b.turnNumber);
}

function sameList<T>(a: readonly T[], b: readonly T[], same: (x: T, y: T) => boolean): boolean {
  return a.length === b.length && a.every((item, index) => {
    const other = b[index];
    return other !== undefined && same(item, other);
  });
}

function sameRun(a: Execution, b: Execution): boolean {
  return a.id === b.id && a.state === b.state && a.ended === b.ended && a.attempt === b.attempt && a.agent === b.agent;
}

function sameSegment(a: SessionSegment, b: SessionSegment): boolean {
  return a.id === b.id && a.started === b.started && a.turnNumber === b.turnNumber && a.sessionNumber === b.sessionNumber
    && a.session.title === b.session.title && a.session.agent === b.session.agent && a.session.created === b.session.created
    && a.prompts === b.prompts && a.jobs === b.jobs
    && sameList(a.parts, b.parts, (x, y) => x === y)
    && sameList(a.entries, b.entries, (x, y) => x === y)
    && sameList(a.runs, b.runs, sameRun);
}

export function reuseSegments(previous: readonly SessionSegment[], next: readonly SessionSegment[]): SessionSegment[] {
  const known = new Map(previous.map((segment) => [segment.id, segment]));
  return next.map((segment) => {
    const old = known.get(segment.id);
    return old && sameSegment(old, segment) ? old : segment;
  });
}

export function activeSegments(segments: readonly SessionSegment[], activeTurns: ReadonlySet<string>): Set<string> {
  return new Set(segments.filter((segment) => segment.parts.some((part) => activeTurns.has(part))).map((segment) => segment.id));
}
