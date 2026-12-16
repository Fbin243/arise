import { describe, expect, it, spyOn } from "bun:test";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { setup as baseSetup } from "./test-support.js";

const FLOW = [
  "id: flow",
  "steps:",
  "  - id: a",
  "    uses: channel.send",
  "    with:",
  "      message: one",
  "  - id: b",
  "    needs:",
  "      - a",
  "    uses: script",
  "    with:",
  "      shell: b",
  "  - id: c",
  "    needs:",
  "      - b",
  "    uses: channel.send",
  "    with:",
  "      message: three",
].join("\n");

const WATCHER = "id: pods\nschedule: every 1m\ninstances:\n  - params: {}\nthen:\n  uses: script\n  with:\n    run: pods.sh\n";

function setup(opts: Parameters<typeof baseSetup>[0] = {}, files: Record<string, string> = {}) {
  const ctx = baseSetup(opts, undefined, { "pipelines/flow.yaml": FLOW, ...files });
  ctx.engine.reloadAll();
  const api = async (method: string, path: string, body?: unknown) => {
    const res = await ctx.app.request(`/api${path}`, {
      method,
      headers: { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  };
  const doctor = { stopFile: join(ctx.dir, "STOP"), startedAt: Date.now() - 120_000, exists: existsSync };
  return { ...ctx, api, doctor };
}

async function failedQuest(opts: Parameters<typeof baseSetup>[0] = { shellResults: [false, true, true] }) {
  const s = setup(opts);
  const id = await s.engine.commands.start(s.rt.name, "ship it", { pipeline: "flow" });
  await s.rt.dispatcher.idle();
  return { ...s, id };
}

function retrySnapshot({ engine, id }: Pick<Awaited<ReturnType<typeof failedQuest>>, "engine" | "id">) {
  const { store } = engine;
  return {
    quest: store.quests.must(id),
    steps: store.steps.list(id),
    stepState: store.stepState.list(id),
    timeline: store.questEvents.list(id),
  };
}

const factsCliProcessTimeout = 60_000;
const factsCliTestTimeout = factsCliProcessTimeout + 10_000;

async function runFactsCli(s: Awaited<ReturnType<typeof failedQuest>>, flags: string[]) {
  let requests = 0;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      requests++;
      return s.rawApp.fetch(request);
    },
  });
  try {
    const cli = fileURLToPath(new URL("../../../cli/src/main.ts", import.meta.url));
    const child = Bun.spawn({
      cmd: [process.execPath, cli, "facts", s.id, ...flags],
      cwd: s.dir,
      env: {
        HOME: s.dir,
        ARISE_HOME: s.home,
        ARISE_API_URL: server.url.origin,
        ARISE_API_TOKEN: "test-api-token",
        ARISE_TUNNEL: "none",
      },
      stdin: "ignore",
      stdout: "ignore",
      stderr: "pipe",
      timeout: factsCliProcessTimeout,
    });
    const [code, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()]);
    if (child.signalCode !== null) {
      throw new Error(
        `Facts CLI ${flags.join(" ")} was terminated by ${child.signalCode} after ${requests} HTTP requests: ${stderr.trim()}`,
      );
    }
    return { code, stderr, requests };
  } finally {
    await server.stop(true);
  }
}

async function questWithFacts() {
  const s = await failedQuest();
  s.engine.store.facts.set(s.id, "qa.edit", 2);
  s.engine.store.facts.set(s.id, "qa.unrelated", { keep: true });
  s.engine.store.facts.set(s.id, "other", "preserved");
  return s;
}

describe("facts CLI", () => {
  it.each([
    ["--replace --set qa.edit=3", ["--replace", "--set", "qa.edit=3"]],
    ["--replace", ["--replace"]],
    ["--replace --file=", ["--replace", "--file="]],
  ] as const)(
    "rejects %s before contacting the daemon",
    async (_label, flags) => {
      const s = await questWithFacts();
      const before = s.engine.store.facts.all(s.id);
      const { code, stderr, requests } = await runFactsCli(s, [...flags]);
      expect(s.engine.store.facts.all(s.id)).toEqual(before);
      expect(code).not.toBe(0);
      expect(stderr).toContain("--replace requires --file");
      expect(requests).toBe(0);
    },
    factsCliTestTimeout,
  );

  it(
    "merges --set updates without removing other facts",
    async () => {
      const s = await questWithFacts();
      const before = s.engine.store.facts.all(s.id);
      expect(await runFactsCli(s, ["--set", "qa.edit=3"])).toMatchObject({ code: 0, stderr: "" });
      expect(s.engine.store.facts.all(s.id)).toEqual({ ...before, "qa.edit": 3 });
    },
    factsCliTestTimeout,
  );

  it.each([
    ["from a file", [], 4],
    ["from a file with --set taking precedence", ["--set", "qa.replacement=5"], 5],
  ] as const)(
    "replaces facts %s and preserves explicit null",
    async (_label, flags, value) => {
      const s = await questWithFacts();
      const file = join(s.dir, "facts.json");
      writeFileSync(file, JSON.stringify({ "qa.replacement": 4, "qa.null": null }));
      expect(await runFactsCli(s, ["--replace", "--file", file, ...flags])).toMatchObject({ code: 0, stderr: "" });
      expect(s.engine.store.facts.all(s.id)).toEqual({ "qa.replacement": value, "qa.null": null });
    },
    factsCliTestTimeout,
  );
});

describe("recovery API", () => {
  it("restart resumes from the failed step and fromStart restarts", async () => {
    const s = await failedQuest();
    expect(s.engine.queries.steps(s.id).map((x) => x.status)).toEqual(["success", "fail", "pending"]);
    expect((await s.api("POST", `/quests/${s.id}/restart`, {})).status).toBe(200);
    await s.rt.dispatcher.idle();
    expect(s.fake.notes.filter((n) => n.text === "one")).toHaveLength(1);
    expect(s.engine.store.quests.must(s.id).completed).toBe(1);
    s.engine.store.quests.patch(s.id, { completed: 0 });
    await s.api("POST", `/quests/${s.id}/restart`, { fromStart: true });
    await s.rt.dispatcher.idle();
    expect(s.fake.notes.filter((n) => n.text === "one")).toHaveLength(2);
  });

  it("validates restart options and accepts an omitted body", async () => {
    const s = await failedQuest();
    expect((await s.api("POST", `/quests/${s.id}/restart`, { fromStart: "yes" })).status).toBe(400);
    const response = await s.app.request(`/api/quests/${s.id}/restart`, { method: "POST" });
    expect(response.status).toBe(200);
    await s.rt.dispatcher.idle();
    expect(s.fake.notes.filter((n) => n.text === "one")).toHaveLength(1);
  });

  it("returns 404 when retrying an unknown step on an unfinished quest", async () => {
    const s = await failedQuest();
    const before = retrySnapshot(s);
    expect(before.quest.completed).toBe(0);
    const response = await s.api("POST", `/quests/${s.id}/steps/zzz/retry`);
    expect(retrySnapshot(s)).toEqual(before);
    expect(response).toEqual({ status: 404, json: { error: "unknown step zzz" } });
  });

  it("returns 409 when retrying while a step is running", async () => {
    const s = setup();
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    s.fake.ports.shell.run = async () => {
      entered.resolve();
      await release.promise;
      return { ok: true, summary: "all green", results: [] };
    };
    const id = await s.engine.commands.start(s.rt.name, "ship it", { pipeline: "flow" });
    try {
      await entered.promise;
      expect(s.engine.store.stepState.state(id, "b")).toBe("running");
      const before = retrySnapshot({ engine: s.engine, id });
      const response = await s.api("POST", `/quests/${id}/steps/b/retry`);
      expect(retrySnapshot({ engine: s.engine, id })).toEqual(before);
      expect(response).toEqual({ status: 409, json: { error: "quest is running a step; interrupt it first" } });
    } finally {
      release.resolve();
      await s.rt.dispatcher.idle();
    }
  });

  it("returns 409 when retrying with a pending agent conversation", async () => {
    const s = await failedQuest();
    s.engine.store.stepState.setMark(s.id, "@quest", "chat.pending", 1);
    const before = retrySnapshot(s);
    const response = await s.api("POST", `/quests/${s.id}/steps/b/retry`);
    expect(retrySnapshot(s)).toEqual(before);
    expect(response).toEqual({ status: 409, json: { error: "agent conversation is pending; wait before reopening steps" } });
  });

  it("returns 200 when retrying a failed step that then succeeds", async () => {
    const s = await failedQuest();
    expect(s.engine.store.stepState.state(s.id, "b")).toBe("failed");
    expect(await s.api("POST", `/quests/${s.id}/steps/b/retry`)).toEqual({ status: 200, json: { ok: true } });
    await s.rt.dispatcher.idle();
    expect(s.engine.store.stepState.state(s.id, "b")).toBe("succeeded");
    expect(s.engine.store.quests.must(s.id).completed).toBe(1);
    expect(s.engine.store.questEvents.list(s.id)).toContainEqual(expect.objectContaining({ kind: "retry_step", detail: "b" }));
  });

  it("keeps unexpected retry errors on the 500 handler", async () => {
    const s = await failedQuest();
    const retry = spyOn(s.rt.dispatcher.controls, "retryStep").mockImplementation(() => {
      throw new Error("retry failed unexpectedly");
    });
    try {
      expect(await s.api("POST", `/quests/${s.id}/steps/b/retry`)).toEqual({
        status: 500,
        json: { error: "retry failed unexpectedly" },
      });
    } finally {
      retry.mockRestore();
    }
  });

  it("skips a step and records a timeline event", async () => {
    const s = await failedQuest({ shellResults: [false] });
    expect((await s.api("POST", `/quests/${s.id}/steps/b/skip`, { reason: "verified manually" })).status).toBe(200);
    await s.rt.dispatcher.idle();
    expect(s.engine.store.quests.must(s.id).completed).toBe(1);
    const kinds = s.engine.store.questEvents.list(s.id).map((e) => e.kind);
    expect(kinds).toContain("skip");
    const detail = s.engine.queries.detail(s.id);
    expect(detail?.steps.find((x) => x.id === "b")?.detail).toBe("skipped: verified manually");
  });

  it("goto resets the step and its dependents", async () => {
    const s = await failedQuest({ shellResults: [true] });
    s.engine.store.quests.patch(s.id, { completed: 0 });
    expect((await s.api("POST", `/quests/${s.id}/steps/b/goto`, { text: "again" })).status).toBe(200);
    await s.rt.dispatcher.idle();
    expect(s.fake.notes.filter((n) => n.text === "three")).toHaveLength(2);
    expect(s.engine.store.questEvents.list(s.id).map((e) => e.kind)).toContain("goto");
  });

  it("edits facts as JSON", async () => {
    const s = await failedQuest();
    s.engine.store.facts.set(s.id, "old", 1);
    const r = await s.api("PUT", `/quests/${s.id}/facts`, { facts: { old: null, fresh: "x" } });
    expect(r.json["changed"]).toEqual(["-old", "+fresh"]);
    expect(s.engine.store.facts.get(s.id, "fresh")).toBe("x");
    expect((await s.api("PUT", `/quests/${s.id}/facts`, { facts: [] })).status).toBe(400);
    expect((await s.api("PUT", `/quests/nope/facts`, { facts: { pause: null } })).status).toBe(500);
  });

  it.each([
    ["merge", false],
    ["replace", true],
  ] as const)("rejects a reserved key without applying the facts %s", async (_mode, replace) => {
    const s = await failedQuest();
    s.engine.store.facts.set(s.id, "existing", 1);
    const path = `/quests/${s.id}`;
    const before = await s.api("GET", path);
    expect(before.json["facts"]).toMatchObject({ existing: 1 });
    const edits = () => s.engine.store.questEvents.list(s.id).filter((e) => e.kind === "facts_edit");
    const events = edits();
    const response = await s.api("PUT", `${path}/facts`, { facts: { fresh: "x", pause: "invalid" }, replace });
    const after = await s.api("GET", path);
    expect({ response, facts: after.json["facts"], events: edits() }).toEqual({
      response: { status: 400, json: { error: expect.stringContaining("pause") } },
      facts: before.json["facts"],
      events,
    });
  });

  it("preserves facts changed after the opening read and records only patched keys", async () => {
    const s = await failedQuest();
    const quest = `/quests/${s.id}`;
    const initial = { items: 13, updated: "old", removed: true, discard: true };
    expect((await s.api("PUT", `${quest}/facts`, { facts: initial })).status).toBe(200);
    const opened = await s.api("GET", quest);
    expect(opened.status).toBe(200);
    expect(opened.json["facts"]).toMatchObject(initial);

    const concurrent = await s.api("PUT", `${quest}/facts`, {
      facts: { parallel: "second writer", updated: "new", removed: null },
    });
    expect(concurrent.status).toBe(200);
    const saved = await s.api("PUT", `${quest}/facts`, { facts: { items: 14, discard: null }, replace: false });
    expect(saved.status).toBe(200);
    expect(saved.json["changed"]).toEqual(["items", "-discard"]);

    const current = await s.api("GET", quest);
    expect(current.status).toBe(200);
    expect(current.json["facts"]).toMatchObject({ items: 14, updated: "new", parallel: "second writer" });
    expect(current.json["facts"]).not.toHaveProperty("removed");
    expect(current.json["facts"]).not.toHaveProperty("discard");
    const events = current.json["events"] as { kind: string; detail: string }[];
    expect(events.filter((event) => event.kind === "facts_edit").map((event) => event.detail)).toEqual([
      "+items, +updated, +removed, +discard",
      "+parallel, updated, -removed",
      "items, -discard",
    ]);
  });

  it("returns 409 when retrying an existing step on a finished quest", async () => {
    const s = await failedQuest({ shellResults: [true] });
    const before = retrySnapshot(s);
    expect(before.quest.completed).toBe(1);
    const response = await s.api("POST", `/quests/${s.id}/steps/a/retry`);
    expect(retrySnapshot(s)).toEqual(before);
    expect(response).toEqual({ status: 409, json: { error: "quest is already finished" } });
  });

  it("exposes pause state and step progress in the quest detail", async () => {
    const s = await failedQuest();
    s.engine.store.stepState.setPause(s.id, {
      reason: "quota",
      step: "b",
      detail: "insufficient_quota",
      until: Date.now() + 60_000,
      at: Date.now(),
    });
    s.engine.store.quests.patch(s.id, { needs_human: 0, activity: "idle" });
    const detail = s.engine.queries.detail(s.id);
    expect(detail?.pause).toMatchObject({ reason: "quota", step: "b" });
    expect(detail?.status).toBe("paused");
    expect(detail?.lane).toBe("needs_you");
    expect(detail?.steps[1]).toMatchObject({ id: "b", needs: ["a"], status: "fail", timeoutMin: 90, retries: 0 });
  });
});

describe("watchdog and doctor", () => {
  it("reminds about a blocked quest and emits an event", async () => {
    const s = await failedQuest();
    const dog = s.engine.recovery;
    const later = Date.now() + 2 * 3_600_000;
    const summary = await dog.scan(later);
    expect(summary.findings).toBe(1);
    expect(s.fake.notes.findLast((note) => note.questId === s.id)).toMatchObject({ kind: "needs_human", questId: s.id });
    expect(s.engine.store.events.recent(5).some((e) => e.name === "arise.quest.reminder")).toBe(true);
    expect(s.engine.store.questEvents.list(s.id).map((e) => e.kind)).toContain("watchdog");
    expect((await dog.scan(later + 60_000)).findings).toBe(0);
  });

  it("alerts once when a watcher turns unhealthy and once when it recovers", async () => {
    const mode = { fail: true };
    const s = setup(
      { script: () => (mode.fail ? { exitCode: 1, stderr: "refused" } : { stdout: "[SILENT]" }) },
      { "cron/pods.yaml": WATCHER },
    );
    s.engine.reloadAll();
    const dog = s.engine.recovery;
    let at = Date.now();
    for (let i = 0; i < 6; i++) {
      s.engine.automation.watches.tick(at);
      await s.engine.automation.watches.idle();
      at += 61_000;
    }
    const first = await dog.scan(at + 10 * 60_000);
    expect(first.watchers).toBe(1);
    const unhealthy = s.engine.store.events.recent(10).filter((e) => e.name === "arise.watcher.unhealthy");
    expect(unhealthy).toHaveLength(1);
    expect(s.fake.notes.filter((n) => n.title === "watcher pods")).toHaveLength(1);
    expect((await dog.scan(at + 11 * 60_000)).watchers).toBe(0);
    const view = await s.api("GET", "/watches");
    const item = (view.json["items"] as { unhealthyAt: number | null; health: { state: string } }[])[0];
    expect(item?.unhealthyAt).not.toBeNull();
    expect(item?.health.state).toBeDefined();
    mode.fail = false;
    const [instance] = s.engine.automation.watches.records.list();
    s.engine.automation.watches.trigger(instance as NonNullable<typeof instance>);
    await s.engine.automation.watches.idle();
    expect((await dog.scan(Date.now())).watchers).toBe(1);
    expect(s.engine.store.events.recent(10).some((e) => e.name === "arise.watcher.recovered")).toBe(true);
  });

  it("serves the doctor report and flags the global stop", async () => {
    const s = setup();
    const ok = await s.api("GET", "/health/doctor");
    expect(ok.status).toBe(200);
    const report = ok.json as { status: string; checks: { id: string; status: string }[] };
    expect(report.checks.map((c) => c.id)).toEqual([
      "daemon",
      "database",
      "disk",
      "runtime",
      "stuck",
      "waiting",
      "watchers",
      "registry",
      "stop",
    ]);
    expect(report.checks.find((c) => c.id === "database")?.status).toBe("ok");
    writeFileSync(join(s.dir, "STOP"), "1");
    const halted = await s.engine.recovery.doctor();
    expect(halted.status).toBe("warn");
    expect(halted.checks.find((c) => c.id === "stop")?.status).toBe("warn");
  });

  it("fails the doctor when the agent runtime is unreachable, and notifies once", async () => {
    const s = setup();
    s.fake.ports.runtime.ping = () => Promise.reject(new Error("connect ECONNREFUSED"));
    const dog = s.engine.recovery;
    const first = await dog.scan();
    expect(first.doctor).toBe("fail");
    const alerts = () => s.fake.notes.filter((n) => n.title === "arise doctor").length;
    expect(alerts()).toBe(1);
    await dog.scan();
    expect(alerts()).toBe(1);
    s.fake.ports.runtime.ping = () => Promise.resolve();
    expect((await dog.scan()).doctor).toBe("ok");
    expect(alerts()).toBe(2);
  });

  it("flags quests that are stuck", async () => {
    const s = await failedQuest();
    s.engine.store.quests.patch(s.id, { needs_human: 0 });
    s.engine.store.steps.set(s.id, "b", "running");
    const report = await s.engine.recovery.doctor(Date.now() + 10 * 60_000);
    expect(report.checks.find((c) => c.id === "stuck")?.status).toBe("fail");
    expect(report.status).toBe("fail");
  });

  it("resumes a quest interrupted by a restart through engine.recover", async () => {
    const s = await failedQuest({ shellResults: [true] });
    s.engine.store.quests.patch(s.id, { completed: 0 });
    s.engine.store.steps.set(s.id, "b", "running");
    s.engine.store.steps.set(s.id, "c", "pending");
    s.engine.store.stepState.setState(s.id, "b", "running");
    s.engine.store.stepState.setState(s.id, "c", "pending");
    await s.engine.recover();
    await s.rt.dispatcher.idle();
    expect(s.engine.store.quests.must(s.id).completed).toBe(1);
    expect(s.fake.notes.filter((n) => n.text === "one")).toHaveLength(1);
  });
});
