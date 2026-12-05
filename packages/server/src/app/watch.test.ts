import { describe, expect, it } from "bun:test";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { ScriptRunArgs } from "@arise/sdk/ports";
import { setup } from "./test-support.js";

interface WatchBody {
  id: string;
  short: string;
  expiresAt: number;
  status: string;
}

interface RunBody {
  status: string;
  detail: string;
  events: number;
}

interface Body {
  error: string;
  created: boolean;
  items: { id: string }[];
  watch: WatchBody;
  run: RunBody;
  runs: RunBody[];
}

const WATCHER = [
  "id: pods",
  "description: pods in a namespace",
  "schedule: every 30s",
  "params:",
  "  - name: ns",
  "    required: true",
  "  - name: level",
  "    default: error",
  "then:",
  "  uses: script",
  "  with:",
  "    run: pods.sh",
  "    args:",
  "      - --ns",
  '      - "{{ns}}"',
  "expires: 10m",
].join("\n");

function harness(output: (a: ScriptRunArgs, n: number) => string, extra: Record<string, string> = {}) {
  const calls: ScriptRunArgs[] = [];
  const s = setup(
    {
      script: (a) => {
        calls.push(a);
        return { stdout: output(a, calls.length) };
      },
    },
    undefined,
    { "cron/pods.yaml": WATCHER, ...extra },
  );
  const api = async (method: string, path: string, body?: unknown) => {
    const res = await s.app.request(`/api${path}`, {
      method,
      headers: { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: res.status, json: (await res.json()) as Body };
  };
  return { ...s, calls, api };
}

async function runNow(s: ReturnType<typeof harness>, id: string) {
  const r = await s.api("POST", `/watches/${id}/run`);
  await s.engine.automation.watches.idle();
  return r;
}

async function expiredWatch(s: ReturnType<typeof harness>) {
  const added = await s.api("POST", "/watches", { watcher: "pods", params: { ns: "dev" } });
  expect(added.status).toBe(200);
  const { id } = added.json.watch;
  const records = s.engine.automation.watches.records;
  const expiredAt = Date.now() - 60_000;
  records.extend(id, expiredAt, expiredAt);
  records.success(id, { n: 1 }, expiredAt);
  expect(records.setStatus(id, "expired", "ttl elapsed", expiredAt)).toBe(true);
  return records.must(id);
}

describe("watch API", () => {
  it("lists the watcher definition through the registry and rejects bad requests", async () => {
    const s = harness(() => "");
    const defs = await s.api("GET", "/watchers");
    expect(defs.json.items.map((i) => i.id)).toContain("pods");
    expect((await s.api("POST", "/watches", {})).status).toBe(400);
    expect((await s.api("POST", "/watches", { watcher: "nope" })).status).toBe(404);
    const missing = await s.api("POST", "/watches", { watcher: "pods", params: {} });
    expect(missing.status).toBe(400);
    expect(missing.json.error).toContain("needs ns");
    expect((await s.api("POST", "/watches", { watcher: "pods", params: { ns: "a" }, every: "1s" })).status).toBe(400);
    expect((await s.api("POST", "/watches", { watcher: "pods", params: { ns: "a" }, quest: "nope" })).status).toBe(404);
    expect((await s.api("POST", "/watches", { watcher: "pods", params: { ns: "a" }, quest: "x", session: "ses_1" })).status).toBe(400);
  });

  it("starts an on-demand instance with defaults, ttl and params, then stops it", async () => {
    const s = harness(() => "");
    const before = Date.now();
    const r = await s.api("POST", "/watches", { watcher: "pods", params: { ns: "dev" }, ttlMin: 5, origin: "agent" });
    expect(r.status).toBe(200);
    expect(r.json.created).toBe(true);
    expect(r.json.watch).toMatchObject({
      watcherId: "pods",
      origin: "agent",
      status: "active",
      params: { ns: "dev", level: "error" },
      everyMs: 30_000,
    });
    expect(r.json.watch.expiresAt).toBeGreaterThanOrEqual(before + 5 * 60_000);
    const again = await s.api("POST", "/watches", { watcher: "pods", params: { ns: "dev" } });
    expect(again.json.created).toBe(false);
    const list = await s.api("GET", "/watches?status=active");
    expect(list.json.items).toHaveLength(1);
    const del = await s.api("DELETE", `/watches/${r.json.watch.short}`);
    expect(del.status).toBe(200);
    expect((await s.api("GET", "/watches")).json.items).toHaveLength(0);
    expect((await s.api("GET", `/watches/${r.json.watch.id}`)).status).toBe(404);
  });

  it.each([-1, 0])("rejects a resume TTL of %i without changing the expired watch", async (ttlMin) => {
    const s = harness(() => "");
    const before = await expiredWatch(s);
    const resumed = await s.api("POST", `/watches/${before.id}/resume`, { ttlMin });
    const stored = s.engine.automation.watches.records.must(before.id);
    expect(resumed.status).toBe(400);
    expect(resumed.json.error).toBe("ttlMin must be positive minutes");
    expect(stored).toEqual(before);
  });

  it.each([
    ["a fractional TTL", { ttlMin: 0.5 }, 0.5],
    ["the default TTL", {}, 120],
  ])("resumes an expired watch with %s", async (_label, body, ttlMin) => {
    const s = harness(() => "");
    const { id } = await expiredWatch(s);
    const duration = ttlMin * 60_000;
    const before = Date.now();
    const resumed = await s.api("POST", `/watches/${id}/resume`, body);
    const after = Date.now();
    expect(resumed.status).toBe(200);
    expect(resumed.json.watch.status).toBe("active");
    expect(resumed.json.watch.expiresAt).toBeGreaterThanOrEqual(before + duration);
    expect(resumed.json.watch.expiresAt).toBeLessThanOrEqual(after + duration);
  });
});

describe("watch execution", () => {
  it("feeds the script the protocol input and env, persists state, emits events and delivers locally", async () => {
    const s = harness((_a, n) =>
      JSON.stringify({
        state: { n },
        events: [{ name: "custom.pods", payload: { n }, key: `p${n}` }],
        notify: `pods run ${n}`,
      }),
    );
    const added = await s.api("POST", "/watches", { watcher: "pods", params: { ns: "dev" } });
    const id = added.json.watch.id;
    expect((await runNow(s, id)).json.run).toMatchObject({ status: "success", events: 1 });
    await runNow(s, id);
    const call = s.calls[1];
    const input = JSON.parse(call?.input ?? "{}");
    expect(input).toMatchObject({
      protocol: 2,
      kind: "watch",
      watcher: "pods",
      params: { ns: "dev", level: "error" },
      state: { n: 1 },
      instance: { id, origin: "user", questId: null, sessionId: null },
    });
    expect(call?.args).toEqual(["--ns", "dev"]);
    expect(call?.env).toMatchObject({ ARISE_KIND: "watch", ARISE_PARAM_NS: "dev", ARISE_PARAM_LEVEL: "error", ARISE_WATCH_ID: id });
    expect(s.engine.automation.watches.records.must(id).state).toEqual({ n: 2 });
    expect(s.engine.store.events.bus(["custom.pods"], 0).map((e) => e.payload)).toEqual([{ n: 1 }, { n: 2 }]);
    const dir = join(s.home, "watch", "output", "pods");
    expect(existsSync(dir)).toBe(true);
    const text = readdirSync(dir)
      .map((f) => readFileSync(join(dir, f), "utf8"))
      .join("");
    expect(text).toContain("pods run 1");
    expect(text).toContain("pods run 2");
    expect((await s.api("GET", `/watches/${id}/runs`)).json.runs).toHaveLength(2);
  });

  it("treats silent output as a silent run and plain text as a notification", async () => {
    let mode = "[SILENT]";
    const s = harness(() => mode);
    const id = (await s.api("POST", "/watches", { watcher: "pods", params: { ns: "dev" } })).json.watch.id;
    expect((await runNow(s, id)).json.run.status).toBe("silent");
    mode = "something happened";
    expect((await runNow(s, id)).json.run.status).toBe("success");
    expect(readdirSync(join(s.home, "watch", "output", "pods"))).toHaveLength(1);
  });

  it("auto-stops when the script returns done and reports failures", async () => {
    const s = harness(() => '{"notify":"all healthy","done":true}');
    const id = (await s.api("POST", "/watches", { watcher: "pods", params: { ns: "dev" } })).json.watch.id;
    await runNow(s, id);
    expect(s.engine.automation.watches.records.must(id)).toMatchObject({ status: "stopped", stopReason: "done" });
    const resumed = await s.api("POST", `/watches/${id}/resume`, { ttlMin: 5 });
    expect(resumed.json.watch.status).toBe("active");
  });

  it("routes to an OpenCode session without local delivery by default", async () => {
    const s = harness(() => '{"notify":"3 pods not ready"}');
    s.engine.store.agentSessions.bind("ses_abc", s.fake.agent.id, "watch");
    const added = await s.api("POST", "/watches", { watcher: "pods", params: { ns: "dev" }, session: "ses_abc" });
    await runNow(s, added.json.watch.id);
    expect(s.fake.sent).toHaveLength(1);
    expect(s.fake.sent[0]?.sessionId).toBe("ses_abc");
    expect(s.fake.sent[0]?.text).toContain("3 pods not ready");
    expect(s.fake.sent[0]?.text).toContain(`arise watch rm ${added.json.watch.short}`);
    expect(existsSync(join(s.home, "watch"))).toBe(false);
  });

  it("routes to a quest as a steer event and a quest note, and stops with the quest", async () => {
    const s = harness(() => '{"notify":"pipeline failed"}');
    const questId = s.engine.life.createQuest(s.rt.id, "do it", "simple");
    const added = await s.api("POST", "/watches", { watcher: "pods", params: { ns: "dev" }, quest: questId.slice(0, 8) });
    expect(added.json.watch).toMatchObject({ questId, status: "active" });
    await runNow(s, added.json.watch.id);
    const steer = s.engine.store.events.bus(["quest.steer"], 0);
    expect(steer).toHaveLength(1);
    expect(steer[0]?.payload).toEqual({ quest: questId, text: "[watch pods] pipeline failed" });
    expect(s.engine.store.questEvents.list(questId).some((e) => e.kind === "watch")).toBe(true);
    await s.engine.commands.stop(questId);
    expect(s.engine.automation.watches.records.must(added.json.watch.id)).toMatchObject({ status: "stopped", stopReason: "quest stopped" });
    const late = await s.api("POST", "/watches", { watcher: "pods", params: { ns: "dev" }, quest: questId });
    expect(late.status).toBe(409);
  });

  it("resets the stored state on request", async () => {
    const s = harness(() => '{"state":{"n":1},"notify":"x"}');
    const id = (await s.api("POST", "/watches", { watcher: "pods", params: { ns: "dev" } })).json.watch.id;
    await runNow(s, id);
    expect(s.engine.automation.watches.records.must(id).state).toEqual({ n: 1 });
    expect((await s.api("POST", `/watches/${id}/reset`)).status).toBe(200);
    expect(s.engine.automation.watches.records.must(id).state).toEqual({});
  });

  it("records a failed run when the script exits non-zero", async () => {
    const s = harness(() => "");
    const original = s.engine.ports.script.run.bind(s.engine.ports.script);
    s.engine.ports.script.run = async (a) => ({ ...(await original(a)), exitCode: 3, stderr: "kubectl unreachable" });
    const id = (await s.api("POST", "/watches", { watcher: "pods", params: { ns: "dev" } })).json.watch.id;
    const r = await runNow(s, id);
    expect(r.json.run).toMatchObject({ status: "fail" });
    expect(r.json.run.detail).toContain("kubectl unreachable");
    expect(s.engine.automation.watches.records.must(id)).toMatchObject({ failures: 1, status: "active" });
  });
});

describe("background watchers", () => {
  const bg = `${WATCHER}\ninstances:\n  - { params: { ns: a } }\n  - { params: { ns: b }, every: 2m }\n`;

  it("reconciles instances from the YAML on reload and keeps them idempotent", () => {
    const s = harness(() => "", { "cron/pods.yaml": bg });
    s.engine.reloadAll();
    s.engine.reloadAll();
    const list = s.engine.automation.watches.records.list();
    expect(list).toHaveLength(2);
    expect(list.map((i) => [i.params["ns"], i.everyMs, i.origin, i.expiresAt]).sort()).toEqual([
      ["a", 30_000, "background", null],
      ["b", 120_000, "background", null],
    ]);
  });

  it("drops instances when the background entry is removed and skips disabled watchers", async () => {
    const s = harness(() => "", { "cron/pods.yaml": bg });
    s.engine.reloadAll();
    const put = await s.api("PUT", "/cron/pods", {
      raw: "id: pods\nthen: { uses: script, with: { run: pods.sh } }\nparams: [{ name: ns }]\ninstances: [{ params: { ns: a } }]\n",
    });
    expect(put.status).toBe(200);
    expect(s.engine.automation.watches.records.list()).toHaveLength(1);
    await s.api("PATCH", "/cron/pods", { enabled: false });
    expect(s.engine.automation.watches.tick()).toHaveLength(0);
  });
});

describe("unified cron templates", () => {
  const legacy = ["id: legacy", "run: legacy.sh", "every: 45s", "ttlMin: 7", "params:", "  - { name: ns, required: true }"].join("\n");

  it("does not load leftover watchers files as cron templates", async () => {
    const s = harness(() => "", { "watchers/legacy.yaml": legacy });
    s.engine.reloadAll();
    const defs = await s.api("GET", "/watchers");
    expect(defs.json.items.map((i) => i.id).sort()).toEqual(["pods"]);
    expect((await s.api("POST", "/watches", { watcher: "legacy", params: { ns: "a" } })).status).toBe(404);
    expect(s.rt.problems.some((p) => p.includes("watchers/legacy"))).toBe(true);
  });

  it("keeps watch history in cron_runs", async () => {
    const s = harness(() => "");
    const r = await s.api("POST", "/watches", { watcher: "pods", params: { ns: "a" } });
    await s.api("POST", `/watches/${r.json.watch.id}/run`);
    await s.engine.automation.watches.idle();
    const rows = s.engine.store.cron.runs(`watch:${r.json.watch.id}`, 10);
    expect(rows.length).toBeGreaterThan(0);
  });
});
