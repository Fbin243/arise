import { expect, test } from "bun:test";
import { normalizeEntry, normalizeStep } from "./normalize.js";

test("rewrites v1 kind, bot, access, action and webhook actions", () => {
  expect(normalizeStep({ id: "a", kind: "agent", bot: "planner", prompt: "go" }).step).toEqual({
    id: "a",
    uses: "agent",
    with: { agent: "planner", prompt: "go" },
  });
  expect(normalizeStep({ id: "s", kind: "shell", run: "ls" }).step["uses"]).toBe("script");
  expect(normalizeEntry("agents", { access: "worktree-write", tools: ["search"] }).raw).toMatchObject({
    permissions: { workspace: "write" },
    runtimeOptions: { opencode: { tools: ["search"] } },
  });
  expect(normalizeEntry("cron", { action: { kind: "pipeline", pipeline: "p" } }).raw["then"]).toEqual({
    uses: "pipeline.start",
    with: { pipeline: "p" },
  });
  expect(normalizeEntry("webhooks", { actions: [{ emit: "custom.x" }] }).raw["then"]).toEqual([
    { uses: "event.emit", with: { event: "custom.x" } },
  ]);
});

test("rejects leftover step watchers", () => {
  expect(() => normalizeStep({ id: "w", kind: "wait", watchers: ["ci"] })).toThrow("watchers:");
});
