import type { TranscriptEntry, TranscriptSession } from "./api";

type ToolStatus = Extract<TranscriptEntry, { kind: "tool" }>["status"];

export function statusMark(status: ToolStatus): string {
  switch (status) {
    case "completed":
      return "✓";
    case "error":
      return "✗";
    case "running":
      return "…";
  }
}

export type ToolCategory = "tool" | "skill" | "mcp" | "agent";

export function toolCategory(name: string): ToolCategory {
  if (name === "skill") return "skill";
  if (name === "task") return "agent";
  if (/^[a-z0-9-]+_[a-z0-9_-]+$/i.test(name) && !name.startsWith("todo")) return "mcp";
  return "tool";
}

export function sessionLabel(s: TranscriptSession, formatTime: (ms: number) => string): string {
  const parts = [s.agent, s.title, formatTime(s.created)];
  return parts.filter((p) => p.length > 0).join(" · ");
}

export interface TranscriptTurn {
  id: string;
  session: TranscriptSession;
  sessionNumber: number;
  turnNumber: number;
  lastTurnNumber: number;
  started: number;
  resumed: number;
  entries: TranscriptEntry[];
}

export interface RunningTranscriptAgent {
  agent: string;
  startedAt: number | null;
}

export function activeTranscriptTurns(turns: readonly TranscriptTurn[], agents: readonly RunningTranscriptAgent[] | undefined, sessionId?: string | null): Set<string> {
  if (agents === undefined) {
    const turn = turns.findLast((item) => item.session.sessionId === sessionId);
    return new Set(turn ? [turn.id] : []);
  }
  return new Set(agents.flatMap(({ agent, startedAt }) => {
    if (startedAt === null) return [];
    const turn = turns.findLast((item) => item.session.agent === agent && item.resumed >= startedAt);
    return turn ? [turn.id] : [];
  }));
}

function sessionTurns(session: TranscriptSession, sessionNumber: number): TranscriptTurn[] {
  const entries = [...session.entries].sort((a, b) => a.ts - b.ts);
  const groups: TranscriptEntry[][] = [[]];
  for (const entry of entries) {
    const current = groups[groups.length - 1];
    if (entry.kind === "prompt" && current && current.length > 0) groups.push([entry]);
    else current?.push(entry);
  }
  return groups.map((group, index) => {
    const started = group[0]?.ts ?? session.created;
    return { id: `${session.sessionId}:${index}`, session, sessionNumber, turnNumber: index + 1, lastTurnNumber: index + 1, started, resumed: started, entries: group };
  });
}

function mergeContinuations(turns: readonly TranscriptTurn[]): TranscriptTurn[] {
  const merged: TranscriptTurn[] = [];
  for (const turn of turns) {
    const last = merged.at(-1);
    if (last?.session.sessionId === turn.session.sessionId) {
      last.entries.push(...turn.entries);
      last.lastTurnNumber = turn.turnNumber;
      last.resumed = turn.started;
    } else {
      merged.push({ ...turn, entries: [...turn.entries] });
    }
  }
  return merged;
}

export function transcriptTurns(sessions: readonly TranscriptSession[]): TranscriptTurn[] {
  return mergeContinuations([...sessions]
    .sort((a, b) => a.created - b.created || a.sessionId.localeCompare(b.sessionId))
    .flatMap((session, index) => sessionTurns(session, index + 1))
    .sort((a, b) => a.started - b.started || a.sessionNumber - b.sessionNumber || a.turnNumber - b.turnNumber));
}

export function isTruncated(entry: TranscriptEntry): boolean {
  switch (entry.kind) {
    case "error":
      return false;
    case "prompt":
    case "text":
    case "reasoning":
    case "tool":
      return entry.truncated;
  }
}
