import { expect, test } from "bun:test";
import type { ChatSession } from "./api";
import { chatKind, groupChats, NO_PROJECT, visibleChats } from "./chat-groups";

function chat(id: string, patch: Partial<ChatSession> = {}): ChatSession {
  return {
    id, agent: "arise", questId: null, title: id, origin: "user", status: "idle", sessionId: null,
    queued: 0, costUsd: 0, preview: null, createdAt: 1, updatedAt: 1, closedAt: null, ...patch,
  };
}

test("each chat lands in exactly one group by pin, activity, done mark and project", () => {
  const sessions = [
    chat("running", { status: "working", project: "web" }),
    chat("pinned-old", { pinnedAt: 1, status: "closed" }),
    chat("open", { project: "web" }),
    chat("done", { doneAt: 5, project: "web" }),
    chat("pinned-new", { pinnedAt: 9, status: "working" }),
    chat("closed", { status: "closed" }),
    chat("api-done", { doneAt: 2, project: "api" }),
  ];
  const groups = groupChats(sessions);
  expect(groups.map((group) => [group.label, group.sessions.map((session) => session.id)])).toEqual([
    ["Pinned", ["pinned-new", "pinned-old"]],
    ["In progress", ["running"]],
    ["In work", ["open"]],
    ["web", ["done"]],
    ["api", ["api-done"]],
    [NO_PROJECT, ["closed"]],
  ]);
  expect(groups.flatMap((group) => group.sessions)).toHaveLength(sessions.length);
  expect(new Set(groups.map((group) => group.key)).size).toBe(groups.length);
});

test("empty sections are omitted and a done chat leaves in work", () => {
  expect(groupChats([])).toEqual([]);
  expect(chatKind(chat("a"))).toBe("work");
  expect(chatKind(chat("a", { doneAt: 1 }))).toBe("project");
  expect(chatKind(chat("a", { doneAt: null, pinnedAt: null }))).toBe("work");
});

test("a group pages its rows but always keeps the selected chat visible", () => {
  const sessions = Array.from({ length: 10000 }, (_, index) => chat(`c${String(index)}`, { status: "closed", project: "web" }));
  const [group] = groupChats(sessions);
  if (!group) throw new Error("Missing group");
  expect(visibleChats(group, 5, null).map((session) => session.id)).toEqual(["c0", "c1", "c2", "c3", "c4"]);
  expect(visibleChats(group, 5, "c9000").map((session) => session.id)).toEqual(["c0", "c1", "c2", "c3", "c4", "c9000"]);
});
