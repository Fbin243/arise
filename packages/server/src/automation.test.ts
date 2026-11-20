import { describe, expect, it } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createScriptRunner } from "@arise/adapters";
import { makeFakePorts, warnRegistries } from "@arise/core";
import type { AgentRunArgs, NotifyEvent } from "@arise/sdk/ports";
import { hmacSha256 } from "@arise/sdk/protocol";
import { deliver } from "./deliver.js";
import { Engine } from "./engine.js";
import { findCron } from "./cron-jobs.js";
import { handleHook } from "./webhook-router.js";

const BUN = "#!/usr/bin/env bun\nconst req = JSON.parse(await Bun.stdin.text());\n";

function setup(files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), "arise-auto-"));
  const home = join(dir, "home");
  const repo = join(dir, "proj");
  mkdirSync(repo, { recursive: true });
  const defaults: Record<string, string> = { "bots/worker.yaml": "id: worker\nmodel: test/default\naccess: read-only\n" };
  for (const [rel, text] of Object.entries({ ...defaults, ...files })) {
    const path = join(home, rel);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
    if (rel.startsWith("scripts/")) chmodSync(path, 0o755);
  }
  const fake = makeFakePorts({ fallback: { worker: "agent says hi" } });
  const agents: AgentRunArgs[] = [];
  const ports = {
    ...fake.ports,
    script: createScriptRunner(),
  };
  const runAgent = fake.agent.runAgent.bind(fake.agent);
  fake.agent.runAgent = (a: AgentRunArgs) => {
    agents.push(a);
    return runAgent(a);
  };
  const engine = new Engine({
    dbPath: ":memory:",
    ports,
    stopFile: join(dir, "STOP"),
    home,
    runtimeRegistry: fake.runtimeRegistry,
  });
  engine.registerRepo(repo);
  return { engine, home, dir, agents, fake };
}

const rowsOf = (engine: Engine, id: string) =>
  engine.store.webhookDeliveries
    .list(id, 1000)
    .reverse()
    .map((r) => ({ status: r.status, detail: r.detail }));

describe("cron script jobs", () => {
  const files = {
    "scripts/tick.ts": `${BUN}const n = (req.state.n ?? 0) + 1;\nconsole.log(JSON.stringify({ state: { n }, events: [{ name: "custom.tick", payload: { n }, key: "t" + n }, { name: "nope.bad" }], notify: "tick " + n + " of " + req.job.id }));\n`,
    "scripts/plain.sh": "#!/bin/sh\ncat >/dev/null\necho plain text result\n",
    "scripts/quiet.sh": "#!/bin/sh\ncat >/dev/null\necho '[SILENT]'\n",
    "scripts/broken.sh": "#!/bin/sh\necho nope >&2\nexit 9\n",
    "cron/tick.yaml": "action: { kind: script, run: tick.ts }\ndeliver: [local]\n",
    "cron/plain.yaml": "action: { kind: script, run: plain.sh }\ndeliver: [local]\n",
    "cron/quiet.yaml": "action: { kind: script, run: quiet.sh }\n",
    "cron/broken.yaml": "action: { kind: script, run: broken.sh }\n",
  };

  const runJob = async (engine: Engine, id: string) => {
    const job = findCron(engine, id);
    if (job === undefined) throw new Error(`no job ${id}`);
    return engine.cron.trigger(job, "manual").done;
  };

  it("persists state between runs, emits events on the bus and delivers locally", async () => {
    const { engine, home } = setup(files);
    const first = await runJob(engine, "tick");
    expect(first).toMatchObject({ status: "success", events: 1 });
    expect(first.detail).toContain("events rejected");
    await runJob(engine, "tick");
    expect(engine.cron.scriptState("tick")).toEqual({ n: 2 });
    expect(engine.store.events.bus(["custom.tick"], 0).map((e) => e.payload)).toEqual([{ n: 1 }, { n: 2 }]);
    const out = join(home, "cron", "output", "tick");
    const texts = readdirSync(out).map((f) => readFileSync(join(out, f), "utf8"));
    expect(texts.join("")).toContain("tick 1 of tick");
    expect(texts.join("")).toContain("tick 2 of tick");
  });

  it("delivers plain text verbatim, stays silent on [SILENT] and fails on non-zero exit", async () => {
    const { engine, home } = setup(files);
    expect((await runJob(engine, "plain")).detail).toContain("delivered local");
    const out = join(home, "cron", "output", "plain");
    expect(readFileSync(join(out, readdirSync(out)[0] ?? ""), "utf8")).toContain("plain text result");
    expect(await runJob(engine, "quiet")).toMatchObject({ status: "success", detail: "silent" });
    expect(existsSync(join(home, "cron", "output", "quiet"))).toBe(false);
    expect(await runJob(engine, "broken")).toMatchObject({ status: "fail", detail: "exit 9: nope" });
  });

  it("runs an agent job with its model pinned and skills, then delivers the text", async () => {
    const { engine, home, agents } = setup({
      "cron/digest.yaml": "action: { kind: agent, bot: worker, model: test/pinned, prompt: 'digest {{date}}' }\ndeliver: [local]\n",
    });
    const run = await runJob(engine, "digest");
    expect(run.status).toBe("success");
    expect(agents[0]).toMatchObject({ agent: "worker", model: "test/pinned" });
    expect(readdirSync(join(home, "cron", "output", "digest"))).toHaveLength(1);
  });

  it("treats a disabled notifier target as a warning and skips it at delivery time", async () => {
    const { engine } = setup({
      "notifiers/off.yaml": "run: a.sh\nenabled: false\n",
      "cron/x.yaml": "action: { kind: script, run: a.sh }\ndeliver: [off, local]\n",
    });
    expect(engine.baseProblems).toEqual([]);
    expect(warnRegistries(engine.baseRegistries)).toEqual(['cron x: notifier "off" is disabled, deliveries to it are skipped']);
    const sent = await deliver(engine, ["off", "local"], { area: "cron", source: "x", title: "x", text: "t" });
    expect(sent[0]).toBe("skipped off (notifier disabled)");
    expect(sent[1]).toStartWith("delivered local");
  });

  it("rejects unknown deliver targets in validation", () => {
    const { engine } = setup({ "cron/x.yaml": "action: { kind: script, run: a.sh }\ndeliver: [nowhere]\n" });
    expect(engine.baseProblems.join("\n")).toContain('unknown deliver target "nowhere"');
  });

  it("runs a manifest then action with cron scriptInput and keeps params plus typed output", async () => {
    const { engine, home } = setup({
      "actions/demo.score.yaml": [
        "id: demo.score",
        "options:",
        "  type: object",
        "  additionalProperties: false",
        "  required: [n, label]",
        "  properties:",
        "    n: { type: number }",
        "    label: { type: string }",
        "outputs:",
        "  type: object",
        "  properties:",
        "    score: { type: number }",
        "run: score.ts",
      ].join("\n"),
      "scripts/score.ts": `${BUN}await Bun.write("ran.score.json", JSON.stringify(req));\nconsole.log(JSON.stringify({ outcome: "success", detail: "n=" + req.params.n, outputs: { score: req.params.n } }));\n`,
      "cron/score.yaml": "then: { uses: demo.score, with: { n: 3, label: '{{job}}' } }\ndeliver: []\n",
    });
    const run = await runJob(engine, "score");
    expect(run).toMatchObject({ status: "success", detail: "n=3" });
    const req = JSON.parse(readFileSync(join(home, "ran.score.json"), "utf8"));
    expect(req.params).toEqual({ n: 3, label: "score" });
    expect(req.job).toBeUndefined();
    expect(req.state).toBeUndefined();
  });

  it("fails a manifest then action before the script runs when options do not parse", async () => {
    const { engine, home } = setup({
      "actions/demo.score.yaml": [
        "id: demo.score",
        "options: { type: object, additionalProperties: false, required: [n], properties: { n: { type: number } } }",
        "outputs: { type: object }",
        "run: score.ts",
      ].join("\n"),
      "scripts/score.ts": `${BUN}await Bun.write("ran.bad.json", "ran");\nconsole.log(JSON.stringify({ outcome: "success" }));\n`,
      "cron/bad.yaml": "then: { uses: demo.score, with: { n: nope } }\ndeliver: []\n",
    });
    const run = await runJob(engine, "bad");
    expect(run.status).toBe("fail");
    expect(existsSync(join(home, "ran.bad.json"))).toBe(false);
  });
});

describe("notifier scripts", () => {
  const sink = (dir: string) => join(dir, "sink.log");
  const make = () => {
    const dir = mkdtempSync(join(tmpdir(), "arise-sink-"));
    const env = `env: { SINK: '${sink(dir)}' }`;
    return {
      dir,
      files: {
        "scripts/sink.sh": '#!/bin/sh\nprintf "%s\\n" "$(cat)" >> "$SINK"\n',
        "notifiers/all.yaml": `run: sink.sh\n${env}\n`,
        "notifiers/failures.yaml": `run: sink.sh\n${env}\nevents: [failed]\nargs: [only-failures]\n`,
        "notifiers/off.yaml": `run: sink.sh\n${env}\nenabled: false\n`,
        "cron/ping.yaml": "action: { kind: script, run: ping.sh }\ndeliver: [all]\n",
        "scripts/ping.sh": "#!/bin/sh\ncat >/dev/null\necho pong\n",
      },
    };
  };

  it("fans out to enabled notifiers whose event filter matches", async () => {
    const m = make();
    const { engine } = setup(m.files);
    engine.reloadAll();
    const notifier = { notify: (e: NotifyEvent) => engine.channels.deliver([], e) };
    await notifier.notify({ questId: "q1", kind: "info", text: "hello" });
    await notifier.notify({ questId: "q1", kind: "failed", text: "boom", actions: ["retry"] });
    const lines = readFileSync(sink(m.dir), "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    expect(lines.map((l) => l.event.kind)).toEqual(["info", "failed", "failed"]);
    expect(lines[1]).toMatchObject({ protocol: 1, kind: "notify", event: { text: "boom", actions: ["retry"], questId: "q1" } });
    expect(engine.notifierResults.get("all")?.ok).toBe(true);
    expect(engine.notifierResults.has("off")).toBe(false);
  });

  it("records a failing notifier without throwing and delivers cron output to a notifier id", async () => {
    const m = make();
    const { engine } = setup({ ...m.files, "scripts/sink.sh": "#!/bin/sh\necho no >&2\nexit 1\n" });
    engine.reloadAll();
    await engine.channels.deliver([], { questId: "q", kind: "info", text: "x" });
    expect(engine.notifierResults.get("all")).toMatchObject({ ok: false, detail: "exit 1: no" });
    const sent = await deliver(engine, ["all", "ghost"], { area: "cron", source: "j", title: "j", text: "t" });
    expect(sent[0]).toContain("delivery to all failed");
    expect(sent[1]).toContain("unknown notifier ghost");
  });
});

describe("webhook signatures", () => {
  const hook = (extra: string) => ({ "webhooks/h.yaml": `secret: '\${HOOK_KEY}'\nactions:\n  - { emit: custom.hit }\n${extra}` });
  const send = (engine: Engine, headers: Record<string, string>, body: string) => handleHook(engine, "h", headers, body, { wait: true });
  process.env.HOOK_KEY = "topsecret";

  it("verifies the github signature header", async () => {
    const { engine } = setup(hook("signature: github\n"));
    const raw = JSON.stringify({ a: 1 });
    const good = { "x-hub-signature-256": `sha256=${hmacSha256("topsecret", raw)}`, "x-github-delivery": "d1" };
    expect((await send(engine, { ...good, "x-hub-signature-256": "sha256=00" }, raw)).status).toBe(401);
    expect((await send(engine, {}, raw)).status).toBe(401);
    expect(await send(engine, good, raw)).toMatchObject({ status: 200, outcome: "ok", events: 1 });
    expect((await send(engine, good, raw)).outcome).toBe("duplicate");
  });

  it("verifies the gitlab token header", async () => {
    const { engine } = setup(hook("signature: gitlab\n"));
    expect((await send(engine, { "x-gitlab-token": "wrong" }, "{}")).status).toBe(401);
    expect((await send(engine, { "x-gitlab-token": "topsecret" }, "{}")).outcome).toBe("ok");
  });

  it("verifies a generic hmac header with a custom name and prefix", async () => {
    const { engine } = setup(hook("signature: generic\nsignatureHeader: x-my-sig\nsignaturePrefix: 'v1='\n"));
    const raw = '{"n":1}';
    expect((await send(engine, { "x-my-sig": hmacSha256("topsecret", raw) }, raw)).status).toBe(401);
    expect((await send(engine, { "x-my-sig": `v1=${hmacSha256("topsecret", raw)}` }, raw)).outcome).toBe("ok");
  });

  it("accepts anything when signature is none and rejects when the secret key is unset", async () => {
    const open = setup(hook("signature: none\n"));
    expect((await send(open.engine, {}, "{}")).outcome).toBe("ok");
    const unset = setup({ "webhooks/h.yaml": `secret: '\${MISSING_KEY}'\nsignature: gitlab\nactions: []\n` });
    expect((await send(unset.engine, { "x-gitlab-token": "" }, "{}")).status).toBe(401);
  });

  it("filters on the event header or the payload kind and on dot-path filters", async () => {
    const { engine } = setup(hook("signature: none\nevents: [merge_request]\nfilter: { object_attributes.action: open }\n"));
    const mr = (action: string) => JSON.stringify({ object_kind: "merge_request", object_attributes: { action } });
    expect((await send(engine, {}, JSON.stringify({ object_kind: "push" }))).body).toBe("event not subscribed");
    expect((await send(engine, {}, mr("close"))).body).toBe("filtered");
    expect((await send(engine, {}, mr("open"))).outcome).toBe("ok");
    expect((await send(engine, { "x-event-type": "merge_request" }, mr("open"))).outcome).toBe("ok");
  });

  it("rate limits per route and answers 202 quickly with the work finishing afterwards", async () => {
    const { engine } = setup(hook("signature: none\nrateLimitPerMin: 2\n"));
    const first = await handleHook(engine, "h", {}, "{}");
    expect(first).toMatchObject({ status: 202, outcome: "accepted" });
    await engine.hooks.idle();
    expect(rowsOf(engine, "h")).toEqual([{ status: "ok", detail: "events 1, actions 1" }]);
    await handleHook(engine, "h", {}, "{}");
    expect((await handleHook(engine, "h", {}, "{}")).status).toBe(429);
  });
});

describe("webhook transform, deliver and agent actions", () => {
  const T = `${BUN}`;
  const files = {
    "scripts/replace.ts": `${T}console.log(JSON.stringify({ title: req.payload.t.toUpperCase(), hdr: req.headers["x-h"], proto: req.protocol, kind: req.kind, raw: req.raw.length }));\n`,
    "scripts/structured.ts": `${T}console.log(JSON.stringify({ payload: { n: 1 }, events: [{ name: "custom.from-transform", payload: { id: req.webhook.id }, key: "k" }], notify: "heads up" }));\n`,
    "scripts/ignore.sh": "#!/bin/sh\ncat >/dev/null\necho '[SILENT]'\n",
    "scripts/fail.sh": "#!/bin/sh\nexit 3\n",
    "scripts/echo-file.sh": '#!/bin/sh\ncat >> "$SINK"\n',
  };

  it("replaces the payload with the script's JSON object", async () => {
    const { engine } = setup({
      ...files,
      "webhooks/t.yaml":
        "transform: replace.ts\nactions:\n  - { emit: custom.t, payloadMap: { title: payload.title, hdr: payload.hdr, proto: payload.proto, kind: payload.kind } }\n",
    });
    const r = await handleHook(engine, "t", { "x-h": "hv" }, '{"t":"abc"}', { wait: true });
    expect(r).toMatchObject({ outcome: "ok", events: 1 });
    expect(engine.store.events.bus(["custom.t"], 0).map((e) => e.payload)).toEqual([
      { title: "ABC", hdr: "hv", proto: 1, kind: "webhook" },
    ]);
  });

  it("emits transform events and delivers its notification", async () => {
    const { engine, home } = setup({
      ...files,
      "webhooks/t.yaml": "transform: structured.ts\ndeliver: [local]\nactions: []\n",
    });
    const r = await handleHook(engine, "t", {}, "{}", { wait: true });
    expect(r.events).toBe(1);
    expect(engine.store.events.bus(["custom.from-transform"], 0).map((e) => e.payload)).toEqual([{ id: "t" }]);
    const out = join(home, "hooks", "output", "t");
    expect(readFileSync(join(out, readdirSync(out)[0] ?? ""), "utf8")).toContain("heads up");
  });

  it("ignores the delivery when the script is silent, empty or fails", async () => {
    for (const script of ["ignore.sh", "fail.sh"]) {
      const { engine } = setup({ ...files, "webhooks/t.yaml": `transform: ${script}\nactions:\n  - { emit: custom.never }\n` });
      const r = await handleHook(engine, "t", {}, "{}", { wait: true });
      expect(r.outcome).toBe("ignored");
      expect(engine.store.events.bus(["custom.never"], 0)).toEqual([]);
      expect(rowsOf(engine, "t")[0]?.status).toBe("ignored");
    }
  });

  it("deliverOnly renders the prompt template to the targets and never calls an agent", async () => {
    const dir = mkdtempSync(join(tmpdir(), "arise-sink-"));
    const sink = join(dir, "s.log");
    const { engine, agents } = setup({
      ...files,
      "notifiers/sink.yaml": `run: echo-file.sh\nenv: { SINK: '${sink}' }\n`,
      "webhooks/d.yaml":
        "prompt: 'Alert {name}: {detail.msg} ({{repo}})'\ndeliverOnly: true\ndeliver: [sink, local]\nactions:\n  - { agent: worker }\n",
    });
    const r = await handleHook(engine, "d", {}, '{"name":"disk","detail":{"msg":"full"}}', { wait: true });
    expect(r).toMatchObject({ outcome: "ok", actions: 0 });
    expect(JSON.parse(readFileSync(sink, "utf8")).event.text).toBe("Alert disk: full ({{repo}})");
    expect(agents).toEqual([]);
  });

  it("accepts the snake_case deliver_only alias", async () => {
    const { engine } = setup({ "webhooks/d.yaml": "prompt: hi\ndeliver_only: true\ndeliver: [local]\n" });
    expect(engine.baseRegistries.webhooks.get("d")?.value.deliverOnly).toBe(true);
  });

  it("runs an agent action with the templated prompt, pinned model and delivers the answer", async () => {
    const { engine, agents, home } = setup({
      "webhooks/a.yaml": "prompt: 'Review {title} by {user.name}'\nactions:\n  - { agent: worker, model: test/pinned }\ndeliver: [local]\n",
    });
    const r = await handleHook(engine, "a", {}, '{"title":"Fix","user":{"name":"ann"}}', { wait: true });
    expect(r.outcome).toBe("ok");
    expect(agents[0]).toMatchObject({ agent: "worker", model: "test/pinned", prompt: "Review Fix by ann" });
    expect(readdirSync(join(home, "hooks", "output", "a"))).toHaveLength(1);
  });

  it("coalesces a burst into one run per key within the window", async () => {
    const { engine } = setup({
      "webhooks/c.yaml":
        "coalesce: { key: '{pr}', windowSec: 0.15, maxWaitSec: 1 }\nactions:\n  - { emit: custom.burst, payloadMap: { pr: payload.pr, n: payload.coalesced } }\n",
    });
    const send = (pr: string) => handleHook(engine, "c", {}, JSON.stringify({ pr }));
    expect((await send("1")).outcome).toBe("coalesced");
    await send("1");
    await send("1");
    await send("2");
    await engine.hooks.idle();
    const payloads = engine.store.events.bus(["custom.burst"], 0).map((e) => e.payload.pr);
    expect(payloads.sort()).toEqual(["1", "2"]);
    const statuses = rowsOf(engine, "c").map((r) => r.status);
    expect(statuses.filter((s) => s === "coalesced")).toHaveLength(4);
    expect(statuses.filter((s) => s === "ok")).toHaveLength(2);
  });

  it("flushes at maxWaitSec even when deliveries keep arriving", async () => {
    const { engine } = setup({
      "webhooks/c.yaml": "coalesce: { key: k, windowSec: 0.2, maxWaitSec: 0.3 }\nactions:\n  - { emit: custom.burst }\n",
    });
    for (let i = 0; i < 4; i++) {
      await handleHook(engine, "c", {}, "{}");
      await new Promise((r) => setTimeout(r, 100));
    }
    await engine.hooks.idle();
    expect(engine.store.events.bus(["custom.burst"], 0).length).toBeGreaterThanOrEqual(1);
    expect(rowsOf(engine, "c").filter((r) => r.status === "ok").length).toBeGreaterThanOrEqual(2);
  });
});
