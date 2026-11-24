import { describe, expect, it, spyOn } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { warnRegistries } from "@arise/core";
import type { NotifyEvent } from "@arise/sdk/ports";
import { hmacSha256 } from "@arise/sdk/protocol";
import { BUN, pump, rowsOf, setup } from "./automation-support.js";
import { deliver } from "../infra/deliver.js";
import type { QuestService } from "./quest-service.js";
import { findCron } from "./cron-jobs.js";
import { handleHook } from "./webhook-router.js";

describe("cron script jobs", () => {
  it("passes typed Trigger options to a real manifest script and rejects invalid or unresolved numbers before dispatch", async () => {
    const { engine, home, agents } = setup({
      "config.yaml": "configVersion: 2\n",
      "agents/worker.yaml": "model: test/default\n",
      "actions/demo.typed.yaml":
        "run: scripts/typed.ts\nwith:\n  type: object\n  additionalProperties: false\n  required: [n, enabled, meta, items, nested, text, mixed]\n  properties:\n    n: { type: number }\n    enabled: { type: boolean }\n    meta: { type: object, required: [literal], properties: { literal: { type: string } }, additionalProperties: false }\n    items: { type: array, items: { type: number } }\n    nested: { type: object, required: [n], properties: { n: { type: number } }, additionalProperties: false }\n    text: { type: string }\n    mixed: { type: string }\noutputs: { type: object }\n",
      "scripts/typed.ts": `${BUN}import { appendFileSync } from "node:fs";\nappendFileSync("typed.jsonl", JSON.stringify(req.params) + "\\n");\nconsole.log(JSON.stringify({ outcome: "success" }));\n`,
      "triggers/typed.yaml":
        'when: custom.typed\nthen:\n  uses: demo.typed\n  with:\n    n: "{{ event.n }}"\n    enabled: "{{ event.enabled }}"\n    meta: "{{ event.meta }}"\n    items: "{{ event.items }}"\n    nested: { n: "{{ event.n }}" }\n    text: "{{ event.text }}"\n    mixed: "count={{ event.n }}"\n',
    });
    try {
      expect(engine.config.baseProblems).toEqual([]);
      const payload = { n: 3, enabled: false, meta: { literal: "{{ event.n }}" }, items: [1, 2], text: "{{ event.n }}" };
      const event = engine.bus.emit("custom.typed", payload, { key: "valid" });
      await pump(engine);
      await pump(engine);
      expect(engine.store.triggers.runOf("typed", event?.id ?? "")?.status).toBe("done");
      const expected = { ...payload, nested: { n: 3 }, mixed: "count=3" };
      expect(
        readFileSync(join(home, "typed.jsonl"), "utf8")
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line)),
      ).toEqual([expected]);
      for (const n of ["wrong", undefined]) {
        const invalid = engine.bus.emit("custom.typed", { ...payload, n });
        await pump(engine);
        expect(engine.store.triggers.runOf("typed", invalid?.id ?? "")?.status).toBe("fail");
      }
      expect(readFileSync(join(home, "typed.jsonl"), "utf8").trim().split("\n")).toHaveLength(1);
      expect(agents).toEqual([]);
    } finally {
      engine.close();
    }
  });

  it("times out a passive scoped wait from its durable timer without another event", async () => {
    let now = Date.now();
    const { engine } = setup({
      "config.yaml": "configVersion: 2\n",
      "agents/worker.yaml": "model: test/default\n",
      "pipelines/expiry.yaml":
        "steps:\n  - id: w\n    uses: wait\n    maxWait: 1m\n    with:\n      triggers: [{ when: custom.never, then: { uses: wait.resolve, with: { outcome: success } } }]\n",
    });
    const clock = spyOn(Date, "now").mockImplementation(() => now);
    try {
      const id = engine.life.createQuest(null, "timeout", "expiry");
      await engine.config.base.pipeline.run(id);
      const binding = engine.store.waits.forStep(id, "w");
      expect(engine.store.jobs.byDedupe(`wait-timeout:${binding?.token}`)?.kind).toBe("quest.advance");
      now += 60_001;
      await pump(engine);
      expect(engine.store.steps.list(id)[0]?.status).toBe("timeout");
      expect(engine.store.waits.forStep(id, "w")).toBeUndefined();
      expect(engine.store.jobs.byDedupe(`wait-timeout:${binding?.token}`)).toBeUndefined();
    } finally {
      engine.close();
      clock.mockRestore();
    }
  });

  it("resolves a waiting attempt through shared triggers and durable jobs without an agent", async () => {
    const { engine, agents } = setup({
      "config.yaml": "configVersion: 2\n",
      "agents/worker.yaml": "model: test/default\n",
      "pipelines/bound.yaml":
        'steps:\n  - id: await\n    uses: wait\n    with:\n      triggers:\n        - when: custom.result\n          match: { key: "{{ facts.ticket.key }}", ok: true }\n          then: { uses: wait.resolve, with: { outcome: success } }\n        - when: custom.result\n          match: { key: "{{ facts.ticket.key }}", ok: false }\n          then: { uses: wait.resolve, with: { outcome: fail } }\n  - { id: saved, uses: facts.set, needs: [await], with: { values: { done: true } } }\n',
    });
    const id = engine.life.createQuest(null, "wait", "bound");
    engine.store.facts.set(id, "ticket", { key: id });
    await engine.config.base.pipeline.run(id);
    expect(engine.life.machine.state(id, "await")).toBe("waiting");
    const binding = engine.store.waits.forStep(id, "await");
    expect(binding).toBeDefined();
    engine.bus.emit("custom.result", { key: "wrong", ok: true });
    await pump(engine);
    expect(engine.life.machine.state(id, "await")).toBe("waiting");
    engine.store.facts.set(id, "ticket", { key: "changed after binding" });
    engine.bus.emit("custom.result", { key: id, ok: true });
    expect(engine.store.triggers.pendingRuns()).toHaveLength(1);
    await pump(engine);
    expect(engine.life.machine.state(id, "await")).toBe("succeeded");
    expect(engine.store.quests.must(id).completed).toBe(1);
    expect(engine.store.outputs.field(id, "await", "payload")).toEqual({ key: id, ok: true });
    expect(engine.store.waits.forStep(id, "await")).toBeUndefined();
    expect(engine.store.triggers.list().filter((row) => row.waitToken === binding?.token)).toEqual([]);
    expect(agents).toEqual([]);
    engine.close();
  });

  it("prioritises failure in the same batch and rejects duplicate and stale attempt resolutions after a loop", async () => {
    const { engine, agents } = setup({
      "config.yaml": "configVersion: 2\n",
      "agents/worker.yaml": "model: test/default\n",
      "pipelines/bound.yaml":
        'steps:\n  - { id: repair, uses: facts.set, when: "input.given == true", with: { values: { repaired: true } } }\n  - id: await\n    uses: wait\n    needs: [repair]\n    with:\n      triggers:\n        - when: custom.result\n          match: { ok: true }\n          then: { uses: wait.resolve, with: { outcome: success } }\n        - when: custom.result\n          match: { ok: false }\n          then: { uses: wait.resolve, with: { outcome: fail } }\n    on: { fail: { goto: repair, prompt: "repair {{ detail }}", maxLoops: 2 } }\n',
    });
    const id = engine.life.createQuest(null, "wait", "bound");
    await engine.config.base.pipeline.run(id);
    const old = engine.store.waits.forStep(id, "await");
    const oldTrigger = engine.store.triggers.list().find((row) => row.waitToken === old?.token && row.then["uses"] === "wait.resolve");
    engine.store.withTx(() => {
      engine.bus.emit("custom.result", { ok: true }, { key: "success-first" });
      engine.bus.emit("custom.result", { ok: false }, { key: "fail-second" });
    });
    await pump(engine);
    expect(engine.life.machine.state(id, "await")).toBe("waiting");
    expect(engine.store.facts.get(id, "repaired")).toBe(true);
    const current = engine.store.waits.forStep(id, "await");
    expect(current?.token).not.toBe(old?.token);
    expect(engine.store.quests.must(id).fix_loops).toBe(1);
    engine.store.jobs.enqueue({
      kind: "trigger.run",
      payload: { triggerId: oldTrigger?.id, eventId: engine.store.events.recent(1)[0]?.id },
      runAt: Date.now(),
    });
    engine.store.jobs.enqueue({ kind: "wait.resolve", payload: { token: old?.token }, runAt: Date.now() });
    expect(engine.bus.emit("custom.result", { ok: false }, { key: "fail-second" })).toBeUndefined();
    await pump(engine);
    expect(engine.store.waits.forStep(id, "await")?.token).toBe(current?.token);
    expect(engine.store.quests.must(id).fix_loops).toBe(1);
    engine.bus.emit("custom.result", { ok: true }, { key: "new-success" });
    await pump(engine);
    expect(engine.store.quests.must(id).completed).toBe(1);
    expect(engine.store.outputs.field(id, "await", "payload")).toEqual({ ok: true });
    expect(agents).toEqual([]);
    engine.close();
  });

  it("runs a quest-scoped YAML Watcher and cleans bindings, watch and jobs on resolution or stop", async () => {
    const { engine, agents } = setup({
      "config.yaml": "configVersion: 2\n",
      "agents/worker.yaml": "model: test/default\n",
      "watchers/demo.status.yaml":
        "run: scripts/status.ts\nparams: { type: object, required: [key], properties: { key: { type: string } }, additionalProperties: false }\nemits: [custom.finished]\n",
      "scripts/status.ts": `${BUN}console.log(JSON.stringify({ events: [{ name: "custom.finished", payload: { key: req.params.key } }], state: {} }));\n`,
      "pipelines/bound.yaml":
        'steps:\n  - id: w\n    uses: wait\n    with:\n      triggers:\n        - when: custom.finished\n          match: { key: "{{ quest.id }}" }\n          then: { uses: wait.resolve, with: { outcome: success } }\n      watch: { uses: demo.status, with: { key: "{{ quest.id }}" }, every: 1m }\n',
    });
    const first = engine.life.createQuest(null, "watch", "bound");
    await engine.config.base.pipeline.run(first);
    const watch = engine.store.watches.byKey(`quest:${first}:w`);
    expect(watch?.status).toBe("active");
    await pump(engine);
    await pump(engine);
    expect(engine.store.watches.must(watch?.id ?? "").lastError).toBeNull();
    expect(engine.store.events.bus(["custom.finished"], 0).map((event) => event.payload)).toEqual([{ key: first }]);
    expect(engine.store.quests.must(first).completed).toBe(1);
    expect(engine.store.watches.must(watch?.id ?? "").status).toBe("stopped");
    expect(engine.store.jobs.byDedupe(`watch:${watch?.id}`)).toBeUndefined();
    const second = engine.life.createQuest(null, "stop", "bound");
    await engine.config.base.pipeline.run(second);
    const stoppedWatch = engine.store.watches.byKey(`quest:${second}:w`);
    engine.life.terminate(second, "stop");
    expect(engine.store.waits.forStep(second, "w")).toBeUndefined();
    expect(engine.store.watches.must(stoppedWatch?.id ?? "").status).toBe("stopped");
    expect(engine.store.jobs.byDedupe(`watch:${stoppedWatch?.id}`)).toBeUndefined();
    engine.bus.emit("custom.finished", { key: second });
    await pump(engine);
    expect(engine.life.machine.state(second, "w")).toBe("cancelled");
    expect(agents).toEqual([]);
    engine.close();
  });

  it("runs a strict v2 local manifest pipeline without an agent", async () => {
    const { engine, agents } = setup({
      "config.yaml": "configVersion: 2\n",
      "agents/worker.yaml": "model: test/default\n",
      "actions/demo.echo.yaml":
        "run: scripts/echo.ts\nwith: { type: object, required: [value], properties: { value: { type: number } }, additionalProperties: false }\noutputs: { type: object, required: [value], properties: { value: { type: number } } }\n",
      "scripts/echo.ts": `${BUN}console.log(JSON.stringify({ outcome: "success", outputs: { value: req.params.value } }));\n`,
      "pipelines/local.yaml":
        'steps:\n  - { id: echo, uses: demo.echo, with: { value: 7 } }\n  - { id: save, uses: facts.set, needs: [echo], with: { values: { value: "{{ steps.echo.outputs.value }}" } } }\n',
    });
    const questId = engine.life.createQuest(null, "local deterministic check", "local");
    await engine.config.base.pipeline.run(questId);
    expect(engine.store.steps.list(questId).map((step) => ({ id: step.step_id, status: step.status, detail: step.detail }))).toEqual([
      { id: "echo", status: "success", detail: "" },
      { id: "save", status: "success", detail: "" },
    ]);
    expect(engine.store.quests.must(questId).completed).toBeTruthy();
    expect(engine.store.outputs.all(questId)["echo"]).toEqual({ value: 7 });
    expect(engine.store.facts.get(questId, "value")).toBe(7);
    expect(agents).toEqual([]);
    engine.close();
  });

  const files = {
    "scripts/tick.ts": `${BUN}const n = (req.state.n ?? 0) + 1;\nconsole.log(JSON.stringify({ state: { n }, events: [{ name: "custom.tick", payload: { n }, key: "t" + n }, { name: "nope.bad" }], notify: "tick " + n + " of " + req.job.id }));\n`,
    "scripts/plain.sh": "#!/bin/sh\ncat >/dev/null\necho plain text result\n",
    "scripts/quiet.sh": "#!/bin/sh\ncat >/dev/null\necho '[SILENT]'\n",
    "scripts/broken.sh": "#!/bin/sh\necho nope >&2\nexit 9\n",
    "cron/tick.yaml": "deliver:\n  - local\nthen:\n  uses: script\n  with:\n    run: tick.ts\n",
    "cron/plain.yaml": "deliver:\n  - local\nthen:\n  uses: script\n  with:\n    run: plain.sh\n",
    "cron/quiet.yaml": "then:\n  uses: script\n  with:\n    run: quiet.sh\n",
    "cron/broken.yaml": "then:\n  uses: script\n  with:\n    run: broken.sh\n",
  };

  const runJob = async (engine: QuestService, id: string) => {
    const job = findCron(engine.config, id);
    if (job === undefined) throw new Error(`no job ${id}`);
    const { done } = engine.automation.cron.trigger(job, "manual");
    await pump(engine);
    return done;
  };

  it("persists state between runs, emits events on the bus and delivers locally", async () => {
    const { engine, home } = setup(files);
    const first = await runJob(engine, "tick");
    expect(first).toMatchObject({ status: "success", events: 1 });
    expect(first.detail).toContain("events rejected");
    await runJob(engine, "tick");
    expect(engine.automation.cron.scriptState("tick")).toEqual({ n: 2 });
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
      "cron/digest.yaml":
        "deliver:\n  - local\nthen:\n  uses: agent\n  with:\n    model: test/pinned\n    prompt: digest {{date}}\n    agent: worker\n",
    });
    const run = await runJob(engine, "digest");
    expect(run.status).toBe("success");
    expect(agents[0]).toMatchObject({ agent: "worker", model: "test/pinned" });
    expect(readdirSync(join(home, "cron", "output", "digest"))).toHaveLength(1);
  });

  it("treats a disabled notifier target as a warning and skips it at delivery time", async () => {
    const { engine } = setup({
      "channels/off.yaml": "enabled: false\nsend: a.sh\n",
      "cron/x.yaml": "deliver:\n  - off\n  - local\nthen:\n  uses: script\n  with:\n    run: a.sh\n",
    });
    expect(engine.config.baseProblems).toEqual([]);
    expect(warnRegistries(engine.config.baseRegistries)).toEqual(['cron x: notifier "off" is disabled, deliveries to it are skipped']);
    const sent = await deliver(engine, ["off", "local"], { area: "cron", source: "x", title: "x", text: "t" });
    expect(sent[0]).toBe("skipped off (notifier disabled)");
    expect(sent[1]).toStartWith("delivered local");
  });

  it("rejects unknown deliver targets in validation", () => {
    const { engine } = setup({ "cron/x.yaml": "deliver:\n  - nowhere\nthen:\n  uses: script\n  with:\n    run: a.sh\n" });
    expect(engine.config.baseProblems.join("\n")).toContain('unknown deliver target "nowhere"');
  });

  it("runs a manifest then action with cron scriptInput and keeps params plus typed output", async () => {
    const { engine, home } = setup({
      "actions/demo.score.yaml": [
        "id: demo.score",
        "outputs:",
        "  type: object",
        "  properties:",
        "    score:",
        "      type: number",
        "run: score.ts",
        "with:",
        "  type: object",
        "  additionalProperties: false",
        "  required:",
        "    - n",
        "    - label",
        "  properties:",
        "    n:",
        "      type: number",
        "    label:",
        "      type: string",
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
        "outputs:",
        "  type: object",
        "run: score.ts",
        "with:",
        "  type: object",
        "  additionalProperties: false",
        "  required:",
        "    - n",
        "  properties:",
        "    n:",
        "      type: number",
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
    process.env["ARISE_TEST_SINK"] = sink(dir);
    const env = "env: [ARISE_TEST_SINK]";
    return {
      dir,
      files: {
        "scripts/sink.sh": '#!/bin/sh\nprintf "%s\\n" "$(cat)" >> "$ARISE_TEST_SINK"\n',
        "channels/all.yaml": `send: sink.sh\n${env}\n`,
        "channels/failures.yaml": `send: sink.sh\n${env}\nevents: [failed]\nargs: [only-failures]\n`,
        "channels/off.yaml": `send: sink.sh\n${env}\nenabled: false\n`,
        "cron/ping.yaml": "deliver:\n  - all\nthen:\n  uses: script\n  with:\n    run: ping.sh\n",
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
    expect(engine.automation.notifierResults.get("all")?.ok).toBe(true);
    expect(engine.automation.notifierResults.has("off")).toBe(false);
  });

  it("records a failing notifier without throwing and delivers cron output to a notifier id", async () => {
    const m = make();
    const { engine } = setup({ ...m.files, "scripts/sink.sh": "#!/bin/sh\necho no >&2\nexit 1\n" });
    engine.reloadAll();
    await engine.channels.deliver([], { questId: "q", kind: "info", text: "x" });
    expect(engine.automation.notifierResults.get("all")).toMatchObject({ ok: false, detail: "exit 1: no" });
    const sent = await deliver(engine, ["all", "ghost"], { area: "cron", source: "j", title: "j", text: "t" });
    expect(sent[0]).toContain("delivery to all failed");
    expect(sent[1]).toContain("unknown notifier ghost");
  });
});

describe("webhook signatures", () => {
  const hook = (extra: string) => ({ "webhooks/h.yaml": `then:\n  - { uses: event.emit, with: { event: custom.hit } }\n${extra}` });
  const send = (engine: QuestService, headers: Record<string, string>, body: string) =>
    handleHook(engine, "h", { headers: headers, raw: body, wait: true });
  process.env.HOOK_KEY = "topsecret";

  it("verifies the github signature header", async () => {
    const { engine } = setup(
      hook(
        "verify:\n  hmac-sha256:\n    secret: HOOK_KEY\n    header: x-hub-signature-256\n    prefix: sha256=\neventHeader: x-github-event\ndeliveryHeader: x-github-delivery\n",
      ),
    );
    const raw = JSON.stringify({ a: 1 });
    const good = { "x-hub-signature-256": `sha256=${hmacSha256("topsecret", raw)}`, "x-github-delivery": "d1" };
    expect((await send(engine, { ...good, "x-hub-signature-256": "sha256=00" }, raw)).status).toBe(401);
    expect((await send(engine, {}, raw)).status).toBe(401);
    expect(await send(engine, good, raw)).toMatchObject({ status: 200, outcome: "ok", events: 1 });
    expect((await send(engine, good, raw)).outcome).toBe("duplicate");
  });

  it("verifies the gitlab token header", async () => {
    const { engine } = setup(hook("verify:\n  token:\n    secret: HOOK_KEY\n    header: x-gitlab-token\neventHeader: x-gitlab-event\n"));
    expect((await send(engine, { "x-gitlab-token": "wrong" }, "{}")).status).toBe(401);
    expect((await send(engine, { "x-gitlab-token": "topsecret" }, "{}")).outcome).toBe("ok");
  });

  it("verifies a generic hmac header with a custom name and prefix", async () => {
    const { engine } = setup(hook("verify:\n  hmac-sha256:\n    secret: HOOK_KEY\n    header: x-my-sig\n    prefix: v1=\n"));
    const raw = '{"n":1}';
    expect((await send(engine, { "x-my-sig": hmacSha256("topsecret", raw) }, raw)).status).toBe(401);
    expect((await send(engine, { "x-my-sig": `v1=${hmacSha256("topsecret", raw)}` }, raw)).outcome).toBe("ok");
  });

  it("accepts anything when signature is none and rejects when the secret key is unset", async () => {
    const open = setup(hook(""));
    expect((await send(open.engine, {}, "{}")).outcome).toBe("ok");
    const unset = setup({
      "webhooks/h.yaml": "then: []\nverify:\n  token:\n    secret: MISSING_KEY\n    header: x-gitlab-token\neventHeader: x-gitlab-event\n",
    });
    expect((await send(unset.engine, { "x-gitlab-token": "" }, "{}")).status).toBe(401);
  });

  it("filters on the event header or the payload kind and on dot-path filters", async () => {
    const { engine } = setup(hook("events:\n  - merge_request\nmatch:\n  body.object_attributes.action: open\n"));
    const mr = (action: string) => JSON.stringify({ object_kind: "merge_request", object_attributes: { action } });
    expect((await send(engine, {}, JSON.stringify({ object_kind: "push" }))).body).toBe("event not subscribed");
    expect((await send(engine, {}, mr("close"))).body).toBe("filtered");
    expect((await send(engine, {}, mr("open"))).outcome).toBe("ok");
    expect((await send(engine, { "x-event-type": "merge_request" }, mr("open"))).outcome).toBe("ok");
  });

  it("rate limits per route and answers 202 quickly with the work finishing afterwards", async () => {
    const { engine } = setup(hook("rateLimit: 2/min\n"));
    const first = await handleHook(engine, "h", { headers: {}, raw: "{}" });
    expect(first).toMatchObject({ status: 202, outcome: "accepted" });
    await engine.automation.hooks.idle();
    expect(rowsOf(engine, "h")).toEqual([{ status: "ok", detail: "events 1, actions 1" }]);
    await handleHook(engine, "h", { headers: {}, raw: "{}" });
    expect((await handleHook(engine, "h", { headers: {}, raw: "{}" })).status).toBe(429);
  });
});
