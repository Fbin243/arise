import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tree } from "../../core/src/test-support.js";
import { migrateConfig } from "./migrate-config.js";

test("previews, rewrites and idempotently migrates agents and action calls", () => {
  const dir = tree({
    "bots/writer.yaml": "model: test/model\naccess: worktree-write\ntools: [search]\n",
    "bots/writer.md": "Write clearly.",
    "pipelines/p.yaml": "steps:\n  - { id: run, kind: agent, bot: writer, prompt: go }\n",
    "cron/j.yaml": "action: { kind: script, run: job.py }\n",
    "webhooks/h.yaml": "actions: [{ emit: custom.ready }]\n",
  });
  expect(migrateConfig(dir, false)).toMatchObject({ written: false, paths: expect.arrayContaining([join(dir, "agents/writer.yaml")]) });
  expect(existsSync(join(dir, "bots/writer.yaml"))).toBe(true);
  expect(migrateConfig(dir, true).written).toBe(true);
  expect(existsSync(join(dir, "bots/writer.yaml"))).toBe(false);
  expect(readFileSync(join(dir, "agents/writer.yaml"), "utf8")).toContain("workspace: write");
  expect(readFileSync(join(dir, "agents/writer.md"), "utf8")).toBe("Write clearly.");
  expect(readFileSync(join(dir, "pipelines/p.yaml"), "utf8")).toContain("uses: agent");
  expect(readFileSync(join(dir, "cron/j.yaml"), "utf8")).toContain("uses: script");
  expect(readFileSync(join(dir, "webhooks/h.yaml"), "utf8")).toContain("uses: event.emit");
  expect(migrateConfig(dir, true)).toEqual({ paths: [], written: true });
});

test("refuses collisions, invalid YAML, removed watchers and writes into source", () => {
  const collision = tree({ "bots/a.yaml": "model: a", "agents/a.yaml": "model: b" });
  expect(() => migrateConfig(collision, true)).toThrow("overwrite");
  expect(readFileSync(join(collision, "agents/a.yaml"), "utf8")).toBe("model: b");
  expect(() => migrateConfig(tree({ "bots/a.yaml": "[]" }), true)).toThrow("mapping");
  expect(() => migrateConfig(tree({ "watchers/a.yaml": "run: a.py" }), true)).toThrow("watchers/");
  expect(() => migrateConfig(process.cwd(), true)).toThrow("source tree");
});

test("rewrites legacy config sections and workspace keys, and is idempotent", () => {
  const dir = tree({
    "config.yaml":
      "integrations:\n  code:\n    plan: { mode: direct }\nextensions:\n  github: { enabled: false }\nworkspace:\n  baseBranch: trunk\n",
    "pipelines/p.yaml": "steps:\n  - { id: r, uses: agent, with: { agent: a, prompt: '{{diff}}', commit: save } }\n",
  });
  const preview = migrateConfig(dir, false);
  expect(preview.paths).toContain(join(dir, "config.yaml"));
  expect(readFileSync(join(dir, "config.yaml"), "utf8")).toContain("integrations:");
  migrateConfig(dir, true);
  const config = readFileSync(join(dir, "config.yaml"), "utf8");
  expect(config).toContain("modules:");
  expect(config).not.toContain("integrations");
  expect(config).not.toContain("extensions");
  expect(config).toContain("base: trunk");
  const pipeline = readFileSync(join(dir, "pipelines/p.yaml"), "utf8");
  expect(pipeline).toContain("{{repo.diff}}");
  expect(pipeline).toContain("checkpoint: save");
  expect(migrateConfig(dir, true)).toEqual({ paths: [], written: true });
});
