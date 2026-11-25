import { describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BUN, pump, rowsOf, setup } from "./automation-support.js";
import { handleHook } from "./webhook-router.js";

describe("webhook transform, deliver and agent actions", () => {
  const T = `${BUN}`;
  const files = {
    "scripts/replace.ts": `${T}console.log(JSON.stringify({ title: req.body.t.toUpperCase(), hdr: req.headers["x-h"], proto: req.protocol, kind: req.kind, raw: req.raw.length }));\n`,
    "scripts/structured.ts": `${T}console.log(JSON.stringify({ body: { n: 1 }, events: [{ name: "custom.from-transform", payload: { id: req.webhook.id }, key: "k" }], notify: "heads up" }));\n`,
    "scripts/ignore.sh": "#!/bin/sh\ncat >/dev/null\necho '[SILENT]'\n",
    "scripts/fail.sh": "#!/bin/sh\nexit 3\n",
    "scripts/echo-file.sh": '#!/bin/sh\ncat >> "$SINK"\n',
  };

  it("keeps normalized body, lowercase headers and query through staging with separate metadata", async () => {
    const { engine } = setup({
      "webhooks/t.yaml": `match:
  body.action: opened
  headers.x-event: issue
then:
  - uses: event.emit
    match: { body.action: opened, query.team: support }
    with:
      event: custom.context
      payload:
        body: "{{ event.body }}"
        headers: "{{ event.headers }}"
        query: "{{ event.query }}"
        name: "{{ eventName }}"
        source: "{{ eventSource }}"
        key: "{{ eventKey }}"
        count: "{{ event.coalesced }}"
        bare: "{{ action }}"
        oldPayload: "{{ payload.action }}"
        oldHeader: "{{ headers.x-event }}"
        oldEvent: "{{ event.action }}"
`,
    });
    const body = { action: "opened", name: "payload-name", source: "payload-source", key: "payload-key" };
    const result = await handleHook(engine, "t", {
      headers: { "X-Event": "issue" },
      query: { team: "support" },
      raw: JSON.stringify(body),
      wait: true,
    });
    expect(result).toMatchObject({ outcome: "ok", events: 1 });
    const original = engine.store.events.bus(["hook.t"], 0)[0];
    expect(original?.payload).toMatchObject({ body, headers: { "x-event": "issue" }, query: { team: "support" }, repo: "" });
    expect(original?.payload).not.toHaveProperty("payload");
    expect(engine.store.events.bus(["custom.context"], 0)[0]?.payload).toEqual({
      body,
      headers: { "x-event": "issue" },
      query: { team: "support" },
      name: "hook.t.ready",
      source: "hook:t",
      key: `ready:${original?.id ?? ""}`,
      count: 1,
      bare: "{{ action }}",
      oldPayload: "{{ payload.action }}",
      oldHeader: "{{ headers.x-event }}",
      oldEvent: "{{ event.action }}",
    });
  });

  it("replaces the payload with the script's JSON object", async () => {
    const { engine } = setup({
      ...files,
      "webhooks/t.yaml":
        'then:\n  - uses: event.emit\n    with:\n      event: custom.t\n      payload:\n        title: "{{ event.body.title }}"\n        hdr: "{{ event.body.hdr }}"\n        proto: "{{ event.body.proto }}"\n        kind: "{{ event.body.kind }}"\nparser: replace.ts\n',
    });
    const r = await handleHook(engine, "t", { headers: { "x-h": "hv" }, raw: '{"t":"abc"}', wait: true });
    expect(r).toMatchObject({ outcome: "ok", events: 1 });
    expect(engine.store.events.bus(["custom.t"], 0).map((e) => e.payload)).toEqual([
      { title: "ABC", hdr: "hv", proto: 1, kind: "webhook" },
    ]);
  });

  it("emits transform events and delivers its notification", async () => {
    const { engine, home } = setup({
      ...files,
      "webhooks/t.yaml": "deliver:\n  - local\nthen: []\nparser: structured.ts\n",
    });
    const r = await handleHook(engine, "t", { headers: {}, raw: "{}", wait: true });
    expect(r.events).toBe(1);
    expect(engine.store.events.bus(["custom.from-transform"], 0).map((e) => e.payload)).toEqual([{ id: "t" }]);
    const out = join(home, "hooks", "output", "t");
    expect(readFileSync(join(out, readdirSync(out)[0] ?? ""), "utf8")).toContain("heads up");
  });

  it("drops a silent transform, and records a failing one as an error that is retried instead of ignored", async () => {
    const quiet = setup({
      ...files,
      "webhooks/t.yaml": "then:\n  - uses: event.emit\n    with:\n      event: custom.never\nparser: ignore.sh\n",
    });
    const dropped = await handleHook(quiet.engine, "t", { headers: {}, raw: "{}", wait: true });
    expect(dropped.outcome).toBe("ignored");
    expect(quiet.engine.store.events.bus(["custom.never"], 0)).toEqual([]);
    expect(rowsOf(quiet.engine, "t")[0]?.status).toBe("ignored");
    const broken = setup({
      ...files,
      "webhooks/t.yaml": "then:\n  - uses: event.emit\n    with:\n      event: custom.never\nparser: fail.sh\n",
    });
    const failed = await handleHook(broken.engine, "t", { headers: {}, raw: "{}", wait: true });
    expect(failed).toMatchObject({ status: 500, outcome: "error" });
    expect(rowsOf(broken.engine, "t")[0]).toMatchObject({ status: "error" });
    const job = broken.engine.store.jobs.byDedupe(`trigger:webhook:t:${broken.engine.store.events.bus(["hook.t"], 0)[0]?.id ?? ""}`);
    expect(job).toMatchObject({ failed: 0, attempts: 1 });
    expect(job?.lastError).toContain("transform failed");
    expect(broken.engine.store.events.bus(["custom.never"], 0)).toEqual([]);
  });

  it("runs the transform once per delivery through the jobs, for every then, and recovers after a failure", async () => {
    const dir = mkdtempSync(join(tmpdir(), "arise-once-"));
    const counter = join(dir, "count");
    const flag = join(dir, "fail");
    writeFileSync(flag, "1");
    const { engine } = setup({
      ...files,
      "scripts/once.sh": `#!/bin/sh\ncat >/dev/null\necho x >> ${counter}\nif [ -f ${flag} ]; then exit 4; fi\necho '{"body":{"n":5}}'\n`,
      "webhooks/t.yaml":
        'then:\n  - uses: event.emit\n    with:\n      event: custom.a\n      payload:\n        n: "{{ event.body.n }}"\n  - uses: event.emit\n    with:\n      event: custom.b\n      payload:\n        n: "{{ event.body.n }}"\nparser: once.sh\n',
    });
    const first = await handleHook(engine, "t", { headers: {}, raw: "{}", wait: true });
    expect(first.outcome).toBe("error");
    unlinkSync(flag);
    await engine.worker.tick(Date.now() + 3_600_000);
    await engine.worker.idle();
    engine.outbox.drain();
    await engine.worker.tick(Date.now() + 3_600_000);
    await engine.worker.idle();
    expect(readFileSync(counter, "utf8").trim().split("\n")).toHaveLength(2);
    expect(engine.store.events.bus(["custom.a"], 0).map((e) => e.payload)).toEqual([{ n: 5 }]);
    expect(engine.store.events.bus(["custom.b"], 0).map((e) => e.payload)).toEqual([{ n: 5 }]);
    expect(engine.store.events.bus(["hook.t.ready"], 0)).toHaveLength(1);
    expect(engine.store.jobs.failed()).toEqual([]);
  });

  it("keeps a delivery that was stored but not processed when the daemon died, and applies per-then filters", async () => {
    const dir = mkdtempSync(join(tmpdir(), "arise-hook-restart-"));
    const dbPath = join(dir, "arise.db");
    const tree = {
      ...files,
      "webhooks/t.yaml":
        'then:\n  - uses: event.emit\n    with:\n      event: custom.opened\n      payload:\n        id: "{{ event.body.id }}"\n    match:\n      body.action: opened\n  - uses: event.emit\n    with:\n      event: custom.closed\n    match:\n      body.action: closed\n',
    };
    const first = setup(tree, { dbPath, dir });
    const rowId = first.engine.store.webhookDeliveries.record("t", { status: "accepted", detail: "accepted", events: 0, actions: 0 });
    first.engine.store.events.add({
      name: "hook.t",
      payload: { body: { action: "opened", id: 9 }, headers: {}, raw: "{}", repo: "", delivery: rowId },
      source: "hook:t",
    });
    first.engine.close();
    const second = setup(tree, { dbPath, dir });
    await second.engine.recover();
    await pump(second.engine);
    await pump(second.engine);
    expect(second.engine.store.events.bus(["custom.opened"], 0).map((e) => e.payload)).toEqual([{ id: 9 }]);
    expect(second.engine.store.events.bus(["custom.closed"], 0)).toEqual([]);
    expect(second.engine.store.webhookDeliveries.get(rowId)).toMatchObject({ status: "ok", events: 1, actions: 2 });
  });

  it("does not skip a custom triggers/*.yaml filter that listens to a webhook event", async () => {
    const { engine } = setup({
      ...files,
      "scripts/tag.ts": `${T}console.log(JSON.stringify({ payload: { tag: "seen", n: req.event.body.n } }));\n`,
      "webhooks/t.yaml": "then:\n  - uses: event.emit\n    with:\n      event: custom.plain\n",
      "triggers/tag.yaml":
        'when: hook.t\nfilter: tag.ts\nthen:\n  uses: event.emit\n  with:\n    event: custom.tagged\n    payload:\n      tag: "{{ event.tag }}"\n      n: "{{ event.n }}"\n',
    });
    await handleHook(engine, "t", { headers: {}, raw: '{"n":3}', wait: true });
    expect(engine.store.events.bus(["custom.tagged"], 0).map((e) => e.payload)).toEqual([{ tag: "seen", n: 3 }]);
    expect(engine.store.events.bus(["custom.plain"], 0)).toHaveLength(1);
  });

  it("deliverOnly renders the prompt template to the targets and never calls an agent", async () => {
    const dir = mkdtempSync(join(tmpdir(), "arise-sink-"));
    const sink = join(dir, "s.log");
    process.env["SINK"] = sink;
    const { engine, agents } = setup({
      ...files,
      "channels/sink.yaml": "env:\n  - SINK\nsend: echo-file.sh\n",
      "webhooks/d.yaml":
        'prompt: "Alert {{ event.body.name }}: {{ event.body.detail.msg }} ({{ event.repo }})"\ndeliverOnly: true\ndeliver:\n  - sink\n  - local\nthen:\n  - uses: agent\n    with:\n      agent: worker\n',
    });
    const r = await handleHook(engine, "d", { headers: {}, raw: '{"name":"disk","detail":{"msg":"full"}}', wait: true });
    expect(r).toMatchObject({ outcome: "ok", actions: 0 });
    expect(JSON.parse(readFileSync(sink, "utf8")).event.text).toBe("Alert disk: full ({{ event.repo }})");
    expect(agents).toEqual([]);
  });

  it("rejects the snake_case deliver_only key", async () => {
    const { engine } = setup({ "config.yaml": "", "webhooks/d.yaml": "prompt: hi\ndeliver_only: true\ndeliver: [local]\n" });
    expect(engine.config.baseRegistries.webhooks.has("d")).toBe(false);
    expect(engine.config.baseProblems.join("\n")).toContain("deliver_only");
  });

  it("runs an agent action with the templated prompt, pinned model and delivers the answer", async () => {
    const { engine, agents, home } = setup({
      "webhooks/a.yaml":
        "prompt: Review {{ event.body.title }} by {{ event.body.user.name }}\ndeliver:\n  - local\nthen:\n  - uses: agent\n    with:\n      agent: worker\n      model: test/pinned\n",
    });
    const r = await handleHook(engine, "a", { headers: {}, raw: '{"title":"Fix","user":{"name":"ann"}}', wait: true });
    expect(r.outcome).toBe("ok");
    expect(agents[0]).toMatchObject({ agent: "worker", model: "test/pinned", prompt: "Review Fix by ann" });
    expect(readdirSync(join(home, "hooks", "output", "a"))).toHaveLength(1);
  });

  it("groups a burst per key in the trigger engine: latest payload, a count, one run per window", async () => {
    const { engine } = setup({
      "webhooks/c.yaml":
        'coalesce:\n  key: "{{ event.body.pr }}"\n  window: 150ms\n  maxWait: 1s\nthen:\n  - uses: event.emit\n    with:\n      event: custom.burst\n      payload:\n        pr: "{{ event.body.pr }}"\n        n: "{{ event.coalesced }}"\n        last: "{{ event.body.seq }}"\n',
    });
    const send = (pr: string, seq: number) => handleHook(engine, "c", { headers: {}, raw: JSON.stringify({ pr, seq }) });
    await send("1", 1);
    await send("1", 2);
    await send("1", 3);
    await send("2", 1);
    await engine.automation.hooks.idle();
    expect(engine.store.jobs.byDedupe(`trigger:webhook:c:1`)?.payload["count"]).toBe(3);
    expect(engine.store.events.bus(["custom.burst"], 0)).toEqual([]);
    await Bun.sleep(250);
    engine.outbox.drain();
    await engine.worker.tick();
    await engine.worker.idle();
    const bursts = engine.store.events
      .bus(["custom.burst"], 0)
      .map((e) => `${String(e.payload["pr"])}:${String(e.payload["n"])}:${String(e.payload["last"])}`);
    expect(bursts.sort()).toEqual(["1:3:3", "2:1:1"]);
    const statuses = rowsOf(engine, "c").map((r) => r.status);
    expect(statuses.filter((x) => x === "coalesced")).toHaveLength(2);
    expect(statuses.filter((x) => x === "ok")).toHaveLength(2);
  });

  it("flushes at maxWaitSec even when deliveries keep arriving", async () => {
    const { engine } = setup({
      "webhooks/c.yaml":
        "coalesce:\n  key: k\n  window: 200ms\n  maxWait: 300ms\nthen:\n  - uses: event.emit\n    with:\n      event: custom.burst\n",
    });
    for (let i = 0; i < 4; i++) {
      await handleHook(engine, "c", { headers: {}, raw: "{}" });
      await engine.automation.hooks.idle();
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(engine.store.events.bus(["custom.burst"], 0).length).toBeGreaterThanOrEqual(1);
  });
});
