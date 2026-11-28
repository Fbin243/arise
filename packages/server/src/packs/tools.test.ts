import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { makeFakePorts } from "@arise/core";
import { scenarioApi } from "../http/app.js";
import { createEnv } from "../app/env.js";
import { QuestService } from "../app/quest-service.js";
import { readProcessEnv } from "../boot/env.js";
import { fixture, manifestText, writeTree } from "./test-support.js";
import { publishPack, runPackTests, validatePackPath } from "./tools.js";

const ROOT = join(import.meta.dir, "../../../../examples/packs");

function service() {
  const f = fixture();
  const fake = makeFakePorts();
  const engine = new QuestService({
    dbPath: ":memory:",
    ports: fake.ports,
    stopFile: join(f.root, "STOP"),
    home: f.home,
    env: createEnv(readProcessEnv()),
    runtimes: () => fake.runtimeRegistry,
  });
  return { f, engine };
}

describe("the sample packs pass their own scenarios", () => {
  test.each(["data-report", "research", "support-triage"])(
    "%s validates and tests clean",
    async (name) => {
      const { engine } = service();
      const path = join(ROOT, name);
      const validation = validatePackPath(engine, { path });
      expect(validation.problems).toEqual([]);
      const report = await runPackTests(engine, { path }, scenarioApi);
      expect(report.problems).toEqual([]);
      expect(report.results.flatMap((r) => r.failures)).toEqual([]);
      expect(report.results.length).toBeGreaterThan(0);
      engine.close();
    },
    60_000,
  );
});

const SCENARIO_PACK = {
  "arise-pack.yaml": manifestText({ id: "acme/scn", version: "1.0.0" }),
  "actions/scn.echo.yaml":
    "run: scripts/echo.sh\nwith: { type: object, properties: { n: { type: integer } } }\noutputs: { type: object, required: [n], properties: { n: { type: integer } } }\n",
  "scripts/echo.sh": '#!/usr/bin/env bash\nprintf \'{"outcome":"success","outputs":{"n":1}}\\n\'\n',
  "pipelines/p.yaml":
    "steps:\n  - id: a\n    uses: scn.echo\n    with: { n: 1 }\n  - id: ask\n    uses: approval\n    needs: [a]\n    with: { message: ok? }\n",
  "triggers/t.yaml": "when: [custom.scn.go]\nthen:\n  uses: pipeline.start\n  with: { pipeline: p, prompt: go }\n",
  "agents/helper.yaml": "name: H\nruntime: opencode\nmodel: m\npermissions: { workspace: read }\n",
};

async function runScenario(text: string) {
  const { f, engine } = service();
  const dir = join(f.root, "scn");
  writeTree(dir, { ...SCENARIO_PACK, "tests/s.yaml": text }, ["scripts/echo.sh"]);
  const report = await runPackTests(engine, { path: dir }, scenarioApi);
  engine.close();
  return report;
}

describe("scenario runner", () => {
  test("emits events, answers a decision and checks outputs and statuses", async () => {
    const report = await runScenario(
      [
        "run:",
        "  - emit: { event: custom.scn.go }",
        "  - decide: { quest: 1, choice: approve }",
        "expect:",
        "  quests:",
        "    - { pipeline: p, completed: true, steps: { a: succeeded, ask: succeeded }, outputs: { a: { n: 1 } } }",
      ].join("\n"),
    );
    expect(report.results.flatMap((r) => r.failures)).toEqual([]);
    expect(report.ok).toBe(true);
  });

  test("reports every mismatch with a precise message", async () => {
    const report = await runScenario(
      [
        "run:",
        "  - start: { pipeline: p }",
        "expect:",
        "  problems: 3",
        "  quests:",
        "    - { pipeline: p, completed: true, blocked: true, steps: { a: failed }, outputs: { a: { n: 2 } }, facts: { x: 1 }, labels: { y: z } }",
        "    - { pipeline: p }",
        "  requests: { nope: [{ path: /x }] }",
        "  prompts: { helper: { count: 1 } }",
      ].join("\n"),
    );
    const failures = report.results[0]?.failures.join("\n") ?? "";
    expect(report.ok).toBe(false);
    for (const part of [
      "expected 3 load problems",
      "1 quests were created, expected 2",
      "quest #1 (p): completed is false",
      "step a is succeeded, expected failed",
      "outputs of a are",
      "facts are",
      "labels are",
      "quest #2 (p) was never created",
      "service nope received 0 requests",
      "agent helper was prompted 0 times",
    ]) {
      expect(failures).toContain(part);
    }
  });

  test("fails with a clear message for unknown cron jobs, webhooks and services", async () => {
    expect((await runScenario("run:\n  - cron: ghost\n")).results[0]?.failures[0]).toContain("unknown cron job ghost");
    expect((await runScenario("run:\n  - webhook: { id: ghost, body: {} }\n")).results[0]?.failures[0]).toContain(
      "webhook ghost answered 404",
    );
    expect((await runScenario("env: { A: '@service:none' }\nrun:\n  - start: { pipeline: p }\n")).results[0]?.failures[0]).toContain(
      "unknown service none",
    );
    expect((await runScenario("run:\n  - decide: { quest: 3, choice: approve }\n")).results[0]?.failures[0]).toContain(
      "quest #3 which does not exist",
    );
  });

  test("scenario files are validated before anything runs", async () => {
    expect((await runScenario("run: []\n")).problems[0]).toContain("tests/s.yaml");
    expect((await runScenario("nope: 1\nrun:\n  - start: { pipeline: p }\n")).ok).toBe(false);
    const { f, engine } = service();
    const dir = join(f.root, "empty");
    writeTree(dir, { "arise-pack.yaml": manifestText() });
    expect((await runPackTests(engine, { path: dir }, scenarioApi)).problems).toEqual(["tests/ has no scenario files (tests/<name>.yaml)"]);
    writeTree(join(f.root, "nomanifest"), { "a.txt": "x" });
    expect((await runPackTests(engine, { path: join(f.root, "nomanifest") }, scenarioApi)).problems[0]).toContain("missing or invalid");
    await expect(runPackTests(engine, { path: join(f.root, "absent") }, scenarioApi)).rejects.toThrow(/no such pack directory/);
    expect((await publishPack(engine, { path: dir, dryRun: true })).ok).toBe(false);
    engine.close();
  });

  test("a pack that does not install is reported as a failure", async () => {
    const { f, engine } = service();
    const dir = join(f.root, "leaky");
    writeTree(dir, {
      ...SCENARIO_PACK,
      "scripts/leak.ts": `const k = "AKIA${"A".repeat(16)}";`,
      "tests/s.yaml": "run:\n  - start: { pipeline: p }\n",
    });
    const report = await runPackTests(engine, { path: dir }, scenarioApi);
    expect(report.ok).toBe(false);
    expect(report.results[0]?.failures[0]).toContain("blocked");
    engine.close();
  });
});
