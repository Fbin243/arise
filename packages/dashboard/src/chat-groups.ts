import type { ChatSession } from "./api";

export type ChatGroupKind = "pinned" | "progress" | "work" | "project";

export interface ChatGroup {
  key: string;
  kind: ChatGroupKind;
  label: string;
  sessions: ChatSession[];
}

export const NO_PROJECT = "No project";

const LABELS: Record<Exclude<ChatGroupKind, "project">, string> = { pinned: "Pinned", progress: "In progress", work: "In work" };

export const PAGE: Record<ChatGroupKind, number> = { pinned: 10, progress: 10, work: 10, project: 5 };

export function isDone(session: ChatSession): boolean {
  return session.doneAt !== null && session.doneAt !== undefined;
}

export function isPinned(session: ChatSession): boolean {
  return session.pinnedAt !== null && session.pinnedAt !== undefined;
}

export function chatKind(session: ChatSession): ChatGroupKind {
  if (isPinned(session)) return "pinned";
  if (session.status === "working") return "progress";
  if (session.status !== "closed" && !isDone(session)) return "work";
  return "project";
}

export function groupChats(sessions: readonly ChatSession[]): ChatGroup[] {
  const fixed: Record<Exclude<ChatGroupKind, "project">, ChatSession[]> = { pinned: [], progress: [], work: [] };
  const projects = new Map<string | null, ChatSession[]>();
  for (const session of sessions) {
    const kind = chatKind(session);
    if (kind !== "project") {
      fixed[kind].push(session);
      continue;
    }
    const project = session.project ?? null;
    const list = projects.get(project) ?? [];
    list.push(session);
    projects.set(project, list);
  }
  fixed.pinned.sort((a, b) => (b.pinnedAt ?? 0) - (a.pinnedAt ?? 0));
  const groups: ChatGroup[] = (["pinned", "progress", "work"] as const)
    .filter((kind) => fixed[kind].length > 0)
    .map((kind) => ({ key: kind, kind, label: LABELS[kind], sessions: fixed[kind] }));
  const loose = projects.get(null);
  projects.delete(null);
  if (loose) projects.set(null, loose);
  for (const [project, list] of projects) {
    groups.push({ key: project === null ? "none" : `project:${project}`, kind: "project", label: project ?? NO_PROJECT, sessions: list });
  }
  return groups;
}

export function visibleChats(group: ChatGroup, limit: number, current: string | null): ChatSession[] {
  return group.sessions.filter((session, index) => index < limit || session.id === current);
}
