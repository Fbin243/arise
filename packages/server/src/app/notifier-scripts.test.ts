import { expect, test } from "bun:test";
import { acceptsKind, scriptBroadcast } from "./notifier-scripts.js";
import type { QuestService } from "./quest-service.js";

test("an empty event filter accepts everything and legacy kinds still match the neutral ones", () => {
  expect(acceptsKind([], "info")).toBe(true);
  expect(acceptsKind(["failed"], "info")).toBe(false);
  expect(acceptsKind(["failed"], "failed")).toBe(true);
  expect(acceptsKind(["cleared"], "quest.completed")).toBe(true);
  expect(acceptsKind(["penalty_zone"], "quest.blocked")).toBe(true);
  expect(acceptsKind(["quest.completed"], "quest.completed")).toBe(true);
  expect(acceptsKind(["cleared"], "quest.blocked")).toBe(false);
});

test("a notifier receives broadcasts only for its own repo's quests, or for any quest when global", () => {
  const repos: Record<string, string> = { q1: "r1", q2: "r2" };
  const engine = {
    store: { quests: { get: (id: string) => (repos[id] === undefined ? undefined : { repo_id: repos[id] }) } },
  } as unknown as QuestService;
  const entry = (repoId: string | null, enabled = true) =>
    ({ repoId, repoName: null, entry: { enabled, value: { events: [] } } }) as unknown as Parameters<typeof scriptBroadcast>[1];
  const message = (questId: string) => ({ questId, kind: "info", text: "x" });
  expect(scriptBroadcast(engine, entry(null))(message("q1"))).toBe(true);
  expect(scriptBroadcast(engine, entry("r1"))(message("q1"))).toBe(true);
  expect(scriptBroadcast(engine, entry("r1"))(message("q2"))).toBe(false);
  expect(scriptBroadcast(engine, entry("r1"))(message("cron:j"))).toBe(false);
  expect(scriptBroadcast(engine, entry(null, false))(message("q1"))).toBe(false);
});
