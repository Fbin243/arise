import { expect, test } from "bun:test";
import { parse } from "yaml";
import { normalizeConfig, normalizeEntry, normalizeStep } from "./normalize.js";

test("rewrites v1 kind, bot, access, action and webhook actions", () => {
  expect(normalizeStep({ id: "a", kind: "agent", bot: "planner", prompt: "go" }).step).toEqual({
    id: "a",
    uses: "agent",
    with: { agent: "planner", prompt: "go" },
  });
  expect(normalizeStep({ id: "s", kind: "shell", run: "ls" }).step["uses"]).toBe("script");
  expect(normalizeEntry("agents", { access: "worktree-write", tools: ["search"] }).raw).toMatchObject({
    permissions: { workspace: "write" },
    runtimeOptions: { opencode: { tools: { search: true } } },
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

test("renames the commit and push options on steps, loop rules and reactions", () => {
  const flat = normalizeEntry("pipelines", {
    steps: [
      { id: "a", kind: "agent", bot: "w", prompt: "go", commit: "save it", on: { fail: { goto: "a", commit: "amend" } } },
      {
        id: "w",
        kind: "wait",
        until: { event: "custom.x" },
        react: [{ event: "custom.y", bot: "w", commit: "fix", push: true }],
      },
    ],
  });
  const [agent, wait] = flat.raw["steps"] as Record<string, unknown>[];
  expect(agent).toMatchObject({ with: { agent: "w", checkpoint: "save it" }, on: { fail: { goto: "a", checkpoint: "amend" } } });
  expect(wait).toMatchObject({ with: { react: [{ event: "custom.y", agent: "w", checkpoint: "fix", publish: true }] } });
  expect(flat.notes.join("\n")).toContain("commit is deprecated, use checkpoint");
  expect(flat.notes.join("\n")).toContain("push is deprecated, use publish");
  const modern = normalizeEntry("pipelines", { steps: [{ id: "a", uses: "agent", with: { agent: "w", commit: "x" } }] });
  expect((modern.raw["steps"] as Record<string, unknown>[])[0]).toMatchObject({ with: { checkpoint: "x" } });
});

test("rewrites the {{diff}} template to {{repo.diff}} everywhere", () => {
  const out = normalizeEntry("pipelines", { steps: [{ id: "a", uses: "agent", with: { agent: "r", prompt: "Review {{diff}}" } }] });
  expect(JSON.stringify(out.raw)).toContain("Review {{repo.diff}}");
  expect(out.notes.join("\n")).toContain("{{diff}} is deprecated, use {{repo.diff}}");
  const cron = normalizeEntry("cron", parse("then: { uses: agent, with: { agent: r, prompt: '{{diff}}' } }"));
  expect(JSON.stringify(cron.raw)).toContain("{{repo.diff}}");
  expect(normalizeEntry("skills", { body: "{{diff}}" }).raw["body"]).toBe("{{repo.diff}}");
  expect(normalizeEntry("pipelines", { steps: [{ id: "a", uses: "script", with: { shell: "x" } }] }).notes).toEqual([]);
});

test("rewrites legacy config sections and keys", () => {
  const out = normalizeConfig({
    integrations: { code: { a: 1 } },
    extensions: { code: { b: 2 }, gh: { enabled: false } },
    workspace: { baseBranch: "trunk" },
    limits: { maxConcurrent: 3 },
  });
  expect(out.raw).toEqual({
    modules: { code: { a: 1, b: 2 }, gh: { enabled: false } },
    workspace: { base: "trunk" },
    limits: { maxConcurrent: 3 },
  });
  expect(out.notes).toHaveLength(3);
  expect(normalizeConfig({ modules: { x: {} } })).toEqual({ raw: { modules: { x: {} } }, notes: [] });
});

test("rejects a bad legacy access value", () => {
  expect(() => normalizeEntry("agents", { access: "root" })).toThrow("access must be");
  expect(normalizeEntry("agents", { access: "read-only" }).raw).toMatchObject({ permissions: { workspace: "read" } });
});
