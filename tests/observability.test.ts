import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { captureTelemetry, instrumentScripts, makeFakePorts } from "@arise/core";
import { ApiAuth, QuestService, createEnv } from "@arise/server";
import { createApp } from "../packages/server/src/http/app.js";
import { ActivityHub } from "../packages/server/src/infra/activity.js";
import { ChangeBroadcaster } from "../packages/server/src/infra/cdc.js";

const PIPELINE = [
  "id: obs",
  "steps:",
  "  - { id: seed, uses: facts.set, with: { values: { n: 1 } } }",
  "  - { id: check, needs: [seed], uses: script, with: { shell: 'test 1 = 1' } }",
  "  - { id: announce, needs: [check], uses: event.emit, with: { event: custom.obs.done, payload: { ok: true } } }",
].join("\n");

const TRIGGER = "id: after\nwhen: custom.obs.done\nthen: { uses: event.emit, with: { event: custom.obs.after } }\n";
const GUARD = "on: [beforeStep]\nrun: audit.py\n";

function rig() {
  const dir = mkdtempSync(join(tmpdir(), "arise-obs-"));
  const home = join(dir, "home");
  mkdirSync(join(home, "pipelines"), { recursive: true });
  mkdirSync(join(home, "guardrails"), { recursive: true });
  mkdirSync(join(home, "triggers"), { recursive: true });
  writeFileSync(join(home, "pipelines", "obs.yaml"), PIPELINE);
  writeFileSync(join(home, "triggers", "after.yaml"), TRIGGER);
  writeFileSync(join(home, "guardrails", "audit.yaml"), GUARD);
  writeFileSync(join(home, "guardrails", "audit.py"), "");
  writeFileSync(join(home, "config.yaml"), "configVersion: 1\nguardrails: [audit]\n");
  const cap = captureTelemetry();
  const fake = makeFakePorts({ script: () => ({ stdout: '{"decision":"allow"}' }) });
  fake.ports.script = instrumentScripts(fake.ports.script, cap.telemetry);
  const engine = new QuestService({
    dbPath: ":memory:",
    ports: fake.ports,
    channels: [fake.channel],
    stopFile: join(dir, "STOP"),
    home,
    env: createEnv(process.env),
    runtimes: () => fake.runtimeRegistry,
    telemetry: cap.telemetry,
  });
  const api = createApp({
    auth: new ApiAuth("test-api-token"),
    engine,
    accounts: {
      models: () => Promise.resolve([]),
      providers: () => Promise.resolve([]),
      connectKey: () => Promise.resolve(),
      startOauth: () => Promise.reject(new Error("unused")),
      oauthStatus: () => Promise.reject(new Error("unused")),
      completeOauth: () => Promise.resolve(),
    },
    cdc: new ChangeBroadcaster(engine.store),
    activity: new ActivityHub(),
    allowedOrigins: [],
    stopFile: join(dir, "STOP"),
  });
  return { engine, cap, api };
}

test("an agent-free quest is observable end to end: logs, spans, metrics and a timeline", async () => {
  const { engine, cap, api } = rig();
  const id = await engine.commands.start(null, "observe me", { pipeline: "obs", labels: { team: "core" } });
  await engine.config.base.dispatcher.idle();
  engine.outbox.drain();
  await engine.worker.tick(Date.now() + 1000);
  await engine.worker.idle();
  expect(engine.store.quests.must(id).completed).toBe(1);

  const stepLines = cap.lines.filter((l) => l.message === "step finished");
  expect(stepLines.map((l) => l.bindings.step_id)).toEqual(["seed", "check", "announce"]);
  for (const line of stepLines) {
    expect(line.bindings).toMatchObject({ quest_id: id, labels: { team: "core" }, attempt: 1 });
    expect(typeof line.bindings.run_id).toBe("string");
  }
  const audit = cap.lines.find((l) => l.message === "script executed");
  expect(audit?.bindings).toMatchObject({ quest_id: id, step_id: "seed" });
  expect(cap.spans.map((s) => s.name)).toEqual(expect.arrayContaining(["step.run", "script.exec", "job.run"]));
  const jobLine = cap.lines.find((l) => l.message === "job started");
  expect(jobLine?.bindings).toMatchObject({ attempt: 1 });
  expect(typeof jobLine?.bindings.job_id).toBe("string");

  const metrics = (await (await api.request("/api/metrics", { headers: { authorization: "Bearer test-api-token" } })).json()) as {
    families: { name: string; samples: { labels: Record<string, string>; value: number }[] }[];
  };
  const names = metrics.families.map((f) => f.name);
  expect(names).toEqual(
    expect.arrayContaining(["arise_jobs_total", "arise_job_run_seconds", "arise_job_wait_seconds", "arise_queue_depth"]),
  );
  const headers = { authorization: "Bearer test-api-token" };
  const text = await (await api.request("/api/metrics?format=prometheus", { headers })).text();
  expect(text).toContain("# TYPE arise_jobs_total counter");
  expect(text).toMatch(/arise_job_run_seconds_bucket\{kind="[^"]+",le="\+Inf"\} \d+/);

  const timeline = (await (await api.request(`/api/quests/${id}/timeline`, { headers })).json()) as {
    transitions: { stepId: string; to: string; sinceStart: number }[];
  };
  const reached = timeline.transitions.filter((t) => t.to === "succeeded").map((t) => t.stepId);
  expect(reached).toEqual(["seed", "check", "announce"]);
  expect(timeline.transitions[0]?.sinceStart).toBe(0);
  expect((await api.request("/api/quests/nope/timeline", { headers })).status).toBe(404);
  expect((await api.request("/api/metrics?format=xml", { headers })).status).toBe(400);
  engine.close();
});
