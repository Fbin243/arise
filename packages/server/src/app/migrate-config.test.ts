import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tree } from "../../../core/src/test-support.js";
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
  expect(migrateConfig(dir, true)).toEqual({ paths: [], written: true, version: 2, unsupported: [] });
});

test("refuses collisions, invalid YAML, removed watchers and writes into source", () => {
  const collision = tree({ "bots/a.yaml": "model: a", "agents/a.yaml": "model: b" });
  expect(() => migrateConfig(collision, true)).toThrow("overwrite");
  expect(readFileSync(join(collision, "agents/a.yaml"), "utf8")).toBe("model: b");
  expect(() => migrateConfig(tree({ "bots/a.yaml": "[]" }), true)).toThrow("mapping");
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
  expect(pipeline).toContain("uses: repo.diff");
  expect(pipeline).toContain("{{ steps.r-diff.outputs.diff }}");
  expect(config).toContain("configVersion: 2");
  expect(pipeline).toContain("checkpoint: save");
  expect(migrateConfig(dir, true)).toEqual({ paths: [], written: true, version: 2, unsupported: [] });
});

test("reports what cannot be migrated with file and line, keeps the layer on v1 and still converts the rest", () => {
  const dir = tree({
    "agents/a.yaml": "model: test/model\naccess: read-only\n",
    "pipelines/review.yaml": "steps:\n  - { id: r, uses: agent, with: { agent: a, verdict: APPROVE } }\n",
    "pipelines/wait.yaml": "steps:\n  - id: w\n    kind: wait\n    until: { event: custom.x }\n    react: [{ event: custom.y, bot: a }]\n",
    "webhooks/h.yaml": "transform: t.sh\nparser: github.hooks\n",
  });
  const preview = migrateConfig(dir, false);
  expect(preview.version).toBe(1);
  expect(preview.unsupported).toHaveLength(3);
  expect(preview.unsupported.join("\n")).toContain("review.yaml:2:45: steps.r.with.verdict");
  expect(preview.unsupported.join("\n")).toContain("wait.react was removed");
  expect(preview.unsupported.join("\n")).toContain("transform and parser cannot be combined");
  const written = migrateConfig(dir, true);
  expect(written).toMatchObject({ written: true, version: 1 });
  expect(readFileSync(join(dir, "agents/a.yaml"), "utf8")).toContain("workspace: read");
  expect(existsSync(join(dir, "config.yaml"))).toBe(false);
});

test("a fully migrated tree validates strictly and is marked configVersion 2", () => {
  const dir = tree({
    "agents/a.yaml": "model: test/model\naccess: read-only\n",
    "pipelines/p.yaml": "limits: { maxFixLoops: 2 }\nsteps:\n  - { id: s, kind: shell, with: { run: ls }, timeoutMin: 3 }\n",
    "webhooks/h.yaml":
      "secret: S\nsignature: github\nfilter: { action: opened }\nactions:\n  - { emit: custom.x, payloadMap: { n: pr.number } }\n",
    "channels/c.yaml": "run: send.sh\ntimeoutSec: 10\n",
  });
  const out = migrateConfig(dir, true);
  expect(out).toMatchObject({ written: true, version: 2, unsupported: [] });
  expect(readFileSync(join(dir, "config.yaml"), "utf8")).toContain("configVersion: 2");
  expect(readFileSync(join(dir, "pipelines/p.yaml"), "utf8")).toContain("timeout: 3m");
  expect(readFileSync(join(dir, "webhooks/h.yaml"), "utf8")).toContain("hmac-sha256");
  expect(migrateConfig(dir, true).paths).toEqual([]);
});
