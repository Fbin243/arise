import { expect, test } from "bun:test";
import { acceptsKind, runNotifier, scriptBroadcast } from "./notifier-scripts.js";
import type { QuestService } from "./quest-service.js";
import { setup } from "./test-support.js";

test("event filters match only exact event names", () => {
  expect(acceptsKind([], "info")).toBe(true);
  expect(acceptsKind(["failed"], "info")).toBe(false);
  expect(acceptsKind(["failed"], "failed")).toBe(true);
  expect(acceptsKind(["cleared"], "quest.completed")).toBe(false);
  expect(acceptsKind(["penalty_zone"], "quest.blocked")).toBe(false);
  expect(acceptsKind(["quest.completed"], "quest.completed")).toBe(true);
  expect(acceptsKind(["cleared"], "quest.blocked")).toBe(false);
});

test("notifier quest payloads keep ref without a duplicate branch field", async () => {
  const { engine, rt, fake } = setup({}, undefined, { "channels/sink.yaml": "send: sink.sh\n" });
  const id = rt.dispatcher.quest(rt.id, "hello", "simple");
  await rt.dispatcher.idle();
  engine.store.quests.patch(id, { ref: "arise/example" });
  expect(await runNotifier(engine, "sink", { questId: id, kind: "info", text: "hello" })).toBeNull();
  const input: unknown = JSON.parse(fake.scriptCalls.at(-1)?.input ?? "{}");
  expect(input).toMatchObject({ event: { quest: { title: "hello", ref: "arise/example", repo: rt.name } } });
  expect(JSON.stringify(input)).not.toContain('"branch"');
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
