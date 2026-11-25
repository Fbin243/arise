import { expect, test } from "bun:test";
import { join } from "node:path";
import { tree } from "../test-support.js";
import { conceptOfPath, validateFile, validateTree } from "./validate-tree.js";
import { formatProblem } from "./yaml-source.js";

const ROOT = join(import.meta.dir, "../../../../");

test("examples/arise validates as configVersion 1", () => {
  const report = validateTree(join(ROOT, "examples/arise"));
  expect(report.problems.map(formatProblem)).toEqual([]);
  expect(report.ok).toBe(true);
  expect(report.files).toBeGreaterThan(10);
});

test("builtin asset trees validate as configVersion 1", () => {
  for (const rel of ["packages/builtins/assets/code", "packages/builtins/assets/github", "packages/builtins/assets/router", "defaults"]) {
    const report = validateTree(join(ROOT, rel));
    expect(report.problems.map(formatProblem)).toEqual([]);
    expect(report.ok).toBe(true);
  }
});

test("conceptOfPath reads the parent folder and reports positional errors", () => {
  expect(conceptOfPath("/x/agents/a.yaml")).toBe("agents");
  expect(conceptOfPath("/x/config.yaml")).toBe("config");
  expect(conceptOfPath("/x/skills/s/SKILL.md")).toBe("skills");
  const dir = tree({
    "config.yaml": "configVersion: 1\n",
    "pipelines/p.yaml": "steps:\n  - { id: s, uses: script, extra: true }\n",
  });
  const report = validateFile(join(dir, "pipelines/p.yaml"));
  expect(report.ok).toBe(false);
  expect(report.problems[0]?.line).toBeGreaterThan(0);
  expect(report.problems[0]?.message).toContain("extra");
});

test("a hyphenated step id in when is reported at its line with the bracket form", () => {
  const dir = tree({
    "config.yaml": "configVersion: 1\n",
    "pipelines/p.yaml":
      "steps:\n  - { id: approve-reply, uses: script }\n  - { id: next, uses: script, needs: [approve-reply], when: \"steps.approve-reply.state == 'succeeded'\" }\n",
  });
  const report = validateFile(join(dir, "pipelines/p.yaml"));
  expect(report.ok).toBe(false);
  expect(report.problems[0]?.line).toBe(3);
  expect(report.problems[0]?.message).toContain('steps["approve-reply"].state');
  const bracket = tree({
    "config.yaml": "configVersion: 1\n",
    "pipelines/p.yaml":
      "steps:\n  - { id: approve-reply, uses: script }\n  - { id: next, uses: script, needs: [approve-reply], when: \"steps['approve-reply'].state == 'succeeded'\" }\n",
  });
  expect(validateFile(join(bracket, "pipelines/p.yaml")).problems).toEqual([]);
});

test("reads skills but rejects unsupported directories, keys and id mismatches", () => {
  const v1 = tree({
    "bots/a.yaml": "model: p/m\naccess: read-only\n",
    "notifiers/n.yaml": "run: send.py\n",
    "skills/s/SKILL.md": "---\ndescription: d\n---\nDo it.\n",
  });
  const report = validateTree(v1);
  expect(report.ok).toBe(false);
  expect(report.problems.map((p) => p.message)).toEqual(["unsupported directory, use agents/", "unsupported directory, use channels/"]);
  const current = tree({
    "config.yaml": "configVersion: 1\n",
    "agents/a.yaml": "id: other\nmodel: p/m\n",
    "skills/house/SKILL.md": "---\nid: nope\ndescription: d\n---\nX\n",
  });
  expect(validateFile(join(current, "agents/a.yaml")).problems[0]?.message).toContain("must match the file name");
  expect(validateTree(current).problems.some((p) => p.message.includes("must match"))).toBe(true);
  expect(conceptOfPath(join(v1, "bots/a.yaml"))).toBeUndefined();
  expect(conceptOfPath(join(v1, "notifiers/n.yaml"))).toBeUndefined();
  expect(validateFile(join(v1, "bots/a.yaml")).problems[0]?.message).toBe("unsupported directory, use agents/");
  expect(validateFile(join(v1, "notifiers/n.yaml")).problems[0]?.message).toBe("unsupported directory, use channels/");
  expect(validateFile(join(v1, "README.md")).ok).toBe(false);
  const badConfig = tree({ "config.yaml": "[]\n" });
  expect(validateTree(badConfig).ok).toBe(false);
  const unsup = tree({ "pipelines/p.yaml": "steps:\n  - { id: r, uses: agent, verdict: X }\n" });
  expect(validateFile(join(unsup, "pipelines/p.yaml")).ok).toBe(false);
  const v1cfg = tree({ "config.yaml": "integrations:\n  code: { plan: { mode: direct } }\n" });
  expect(validateTree(v1cfg).problems.map(formatProblem).join("\n")).toContain("use modules");
  const list = tree({ "config.yaml": "configVersion: 1\n", "pipelines/p.yaml": "[]\n" });
  expect(validateFile(join(list, "pipelines/p.yaml")).ok).toBe(false);
  const broken = tree({ "config.yaml": "configVersion: 1\n", "agents/a.yaml": "model: [\n" });
  expect(validateFile(join(broken, "agents/a.yaml")).ok).toBe(false);
  const badAccess = tree({ "config.yaml": "agents:\n  w: { access: root }\n" });
  expect(validateTree(badAccess).ok).toBe(false);
});

test("current rejects templates on non-template fields and inline script code", () => {
  const dir = tree({
    "config.yaml": "configVersion: 1\n",
    "cron/c.yaml": "schedule: '{{ hour }}'\nthen: { uses: pipeline.start, with: { pipeline: p } }\n",
    "channels/n.yaml": "send: |\n  #!/bin/sh\n  echo hi\n",
  });
  const cron = validateFile(join(dir, "cron/c.yaml"));
  expect(cron.problems.map(formatProblem).join("\n")).toContain("templates are only allowed");
  const channel = validateFile(join(dir, "channels/n.yaml"));
  expect(channel.problems.map(formatProblem).join("\n")).toMatch(/path to a file|multi-line|shebang/);
});
