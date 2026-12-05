import { describe, expect, test } from "bun:test";
import { cpSync, rmSync } from "node:fs";
import { join } from "node:path";
import { makeFakePorts } from "@arise/core";
import { stringify } from "yaml";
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

const supportTriageScenarios = ["high-priority.yaml", "routine-ticket.yaml"] as const;

describe("the sample packs pass their own scenarios", () => {
  test.each(["data-report", "research"])(
    "%s validates and tests clean",
    async (name) => {
      const { f, engine } = service();
      try {
        const path = join(ROOT, name);
        expect(validatePackPath(engine, { path }).problems).toEqual([]);
        const report = await runPackTests(engine, { path }, scenarioApi);
        expect(report.problems).toEqual([]);
        expect(report.results.flatMap((r) => r.failures)).toEqual([]);
        expect(report.results.length).toBeGreaterThan(0);
      } finally {
        engine.close();
        rmSync(f.root, { recursive: true, force: true });
      }
    },
    60_000,
  );

  test.each(supportTriageScenarios)(
    "support-triage validates and passes %s",
    async (name) => {
      const { f, engine } = service();
      try {
        const source = join(ROOT, "support-triage");
        const path = join(f.root, "support-triage");
        const excluded = new Set(
          supportTriageScenarios.filter((scenario) => scenario !== name).map((scenario) => join(source, "tests", scenario)),
        );
        cpSync(source, path, { recursive: true, filter: (file) => !excluded.has(file) });
        expect(validatePackPath(engine, { path }).problems).toEqual([]);
        const report = await runPackTests(engine, { path }, scenarioApi);
        expect(report).toMatchObject({ ok: true, problems: [], results: [{ name, ok: true, failures: [] }] });
      } finally {
        engine.close();
        rmSync(f.root, { recursive: true, force: true });
      }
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
  "pipelines/record.yaml": [
    "steps:",
    "  - { id: ask, uses: agent, with: { agent: helper, prompt: record } }",
    "  - id: post",
    "    uses: scn.post",
    "    needs: [ask]",
    "    with: { path: '{{ facts.path }}', endpoint: '{{ facts.endpoint }}' }",
  ].join("\n"),
  "actions/scn.post.yaml": [
    "run: scripts/post.ts",
    "with: { type: object, required: [path, endpoint], properties: { path: { type: string }, endpoint: { type: string } } }",
    "outputs: { type: object }",
  ].join("\n"),
  "scripts/post.ts": [
    "const { params } = JSON.parse(await Bun.stdin.text());",
    "const response = await fetch(process.env[params.endpoint] + params.path, {",
    "  method: 'POST',",
    "  headers: { 'Content-Type': 'application/json', 'X-Scenario': 'checkpoint' },",
    "  body: JSON.stringify({ event: { path: params.path, extra: true } }),",
    "});",
    "const outcome = response.ok ? 'success' : 'fail';",
    "console.log(JSON.stringify({ outcome }));",
  ].join("\n"),
};

async function runScenario(text: string) {
  const { f, engine } = service();
  const dir = join(f.root, "scn");
  writeTree(dir, { ...SCENARIO_PACK, "tests/s.yaml": text }, ["scripts/echo.sh"]);
  try {
    return await runPackTests(engine, { path: dir }, scenarioApi);
  } finally {
    engine.close();
  }
}

const RECORD_FIXTURES = {
  agents: { helper: { reply: "Ready" } },
  services: { recorder: {} },
  env: { RECORD_URL: "@service:recorder" },
};
const RECORDED_QUEST = { pipeline: "record", completed: true, steps: { ask: "succeeded", post: "succeeded" } };

function record(path: string, endpoint = "RECORD_URL") {
  return { start: { pipeline: "record", facts: { path, endpoint } } };
}

function recorded(path: string) {
  return { method: "POST", path, body: { event: { path } }, headers: { "X-Scenario": "checkpoint" } };
}

describe("scenario checkpoints", () => {
  test("checks quests and ordered cumulative requests across settled boundaries", async () => {
    const report = await runScenario(
      stringify({
        ...RECORD_FIXTURES,
        run: [
          { checkpoint: { quests: [] } },
          { checkpoint: { requests: { recorder: [] } } },
          record("/first"),
          { checkpoint: { quests: [RECORDED_QUEST] } },
          { checkpoint: { requests: { recorder: [recorded("/first")] } } },
          record("/second"),
          {
            checkpoint: {
              quests: [
                { ...RECORDED_QUEST, facts: { path: "/first" } },
                { ...RECORDED_QUEST, facts: { path: "/second" } },
              ],
              requests: { recorder: [recorded("/first"), recorded("/second")] },
            },
          },
        ],
        expect: { prompts: { helper: { count: 2 } } },
      }),
    );
    expect(report).toMatchObject({ ok: true, problems: [], results: [{ name: "s.yaml", ok: true, failures: [] }] });
  });

  test.each([false, true])("only executes the later loopback marker when the checkpoint passes: %s", async (passes) => {
    const markers: string[] = [];
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(req) {
        markers.push(`${req.method} ${new URL(req.url).pathname}`);
        return new Response();
      },
    });
    try {
      const report = await runScenario(
        stringify({
          ...RECORD_FIXTURES,
          env: { ...RECORD_FIXTURES.env, MARKER_URL: server.url.href },
          run: [
            record("/first"),
            {
              checkpoint: {
                quests: [{ ...RECORDED_QUEST, completed: passes }],
                requests: { recorder: passes ? [recorded("/first")] : [] },
              },
            },
            record("/marker", "MARKER_URL"),
          ],
          expect: { quests: [RECORDED_QUEST, RECORDED_QUEST] },
        }),
      );
      const failures = passes
        ? []
        : [
            "s.yaml: checkpoint at action 2: quest #1 (record): completed is true",
            "s.yaml: checkpoint at action 2: service recorder received 1 requests, expected 0",
          ];
      expect(report).toMatchObject({ ok: passes, problems: [], results: [{ name: "s.yaml", ok: passes, failures }] });
      expect(markers).toEqual(passes ? ["POST /marker"] : []);
    } finally {
      await server.stop(true);
    }
  });

  test("still checks top-level expectations after a passing checkpoint", async () => {
    const report = await runScenario(
      stringify({
        ...RECORD_FIXTURES,
        run: [record("/first"), { checkpoint: { requests: { recorder: [recorded("/first")] } } }],
        expect: { requests: { recorder: [] } },
      }),
    );
    expect(report).toMatchObject({
      ok: false,
      problems: [],
      results: [{ name: "s.yaml", ok: false, failures: ["service recorder received 1 requests, expected 0"] }],
    });
  });

  test("rejects a request list in the wrong order even when its count matches", async () => {
    const report = await runScenario(
      stringify({
        ...RECORD_FIXTURES,
        run: [
          record("/first"),
          { checkpoint: { requests: { recorder: [recorded("/first")] } } },
          record("/second"),
          { checkpoint: { requests: { recorder: [recorded("/second"), recorded("/first")] } } },
        ],
      }),
    );
    expect(report).toMatchObject({
      ok: false,
      problems: [],
      results: [
        {
          name: "s.yaml",
          ok: false,
          failures: [
            expect.stringContaining("s.yaml: checkpoint at action 4: service recorder request #1 is"),
            expect.stringContaining("s.yaml: checkpoint at action 4: service recorder request #2 is"),
          ],
        },
      ],
    });
  });

  test.each([
    "checkpoint: {}",
    "checkpoint: { quests: [], prompts: {} }",
    "checkpoint: { requests: {}, problems: 0 }",
    "checkpoint: { quests: {} }",
    "checkpoint: { requests: { recorder: {} } }",
    "checkpoint: { quests: [] }, start: { pipeline: p }",
  ])("rejects invalid checkpoint syntax: %s", async (entry) => {
    const report = await runScenario(`run:\n  - { ${entry} }\n`);
    expect(report.problems[0]).toContain("tests/s.yaml: run.0");
    expect(report).toMatchObject({ ok: false, results: [] });
  });
});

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
