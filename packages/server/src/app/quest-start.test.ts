import { describe, expect, it } from "bun:test";
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ScriptRunArgs } from "@arise/sdk/ports";
import { setup } from "./test-support.js";

interface Body {
  watch: { id: string };
  run: { status: string; detail: string };
}

const WATCHER = ["id: finder", "schedule: every 30s", "then:", "  uses: script", "  with:", "    run: find.sh", "expires: 120m"].join("\n");

function harness(output: (n: number) => unknown) {
  const calls: ScriptRunArgs[] = [];
  const s = setup(
    {
      script: (a) => {
        calls.push(a);
        return { stdout: JSON.stringify(output(calls.length)) };
      },
    },
    undefined,
    { "cron/finder.yaml": WATCHER },
  );
  const api = async (method: string, path: string, body?: unknown) => {
    const res = await s.app.request(`/api${path}`, {
      method,
      headers: { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return (await res.json()) as Body;
  };
  const tick = async (id: string) => {
    const r = await api("POST", `/watches/${id}/run`);
    await s.engine.automation.watches.idle();
    await s.rt.dispatcher.idle();
    return r;
  };
  return { ...s, calls, api, tick };
}

describe("watch start requests", () => {
  it("starts a quest on a registered repo and skips the same dedupe key", async () => {
    const s = harness(() => ({
      start: [{ pipeline: "simple", repo: "proj", prompt: "ticket T-1: do it", facts: { "jira.key": "T-1" }, dedupeKey: "T-1" }],
    }));
    const id = (await s.api("POST", "/watches", { watcher: "finder" })).watch.id;
    const first = await s.tick(id);
    expect(first.run.detail).toContain("started on proj");
    const quests = s.engine.store.quests.all();
    expect(quests).toHaveLength(1);
    expect(quests[0]?.title).toBe("ticket T-1: do it");
    expect(s.engine.store.facts.all(quests[0]?.id ?? "")["jira.key"]).toBe("T-1");
    const second = await s.tick(id);
    expect(second.run.detail).toBe("silent");
    expect(s.engine.store.quests.all()).toHaveLength(1);
    expect(s.engine.store.events.bus(["quest.start"], 0)).toHaveLength(1);
  });

  it("starts the same dedupe key again once the earlier quest is terminal", async () => {
    const s = harness(() => ({ start: [{ pipeline: "simple", repo: "proj", prompt: "ticket T-2", dedupeKey: "T-2" }] }));
    const id = (await s.api("POST", "/watches", { watcher: "finder" })).watch.id;
    await s.tick(id);
    const first = s.engine.store.quests.all()[0]?.id ?? "";
    s.engine.store.quests.patch(first, { terminated: 1, stage: "failed" });
    expect((await s.tick(id)).run.detail).toContain("started on proj");
    expect(s.engine.store.quests.all()).toHaveLength(2);
    expect((await s.tick(id)).run.detail).toBe("silent");
    expect(s.engine.store.quests.all()).toHaveLength(2);
    expect(s.engine.store.events.bus(["quest.start"], 0)).toHaveLength(1);
  });

  it("keeps skipping while a routed child quest is still active", async () => {
    const s = harness(() => ({ start: [{ pipeline: "simple", repo: "proj", prompt: "ticket T-3", dedupeKey: "T-3" }] }));
    const id = (await s.api("POST", "/watches", { watcher: "finder" })).watch.id;
    await s.tick(id);
    const parent = s.engine.store.quests.all()[0]?.id ?? "";
    const rt = [...s.engine.config.repos.values()][0];
    const child = await s.engine.commands.start(rt?.id ?? "", "child", { pipeline: "simple", parent });
    s.engine.store.quests.patch(parent, { completed: 1, stage: "done" });
    expect((await s.tick(id)).run.detail).toBe("silent");
    s.engine.store.quests.patch(child, { terminated: 1 });
    expect((await s.tick(id)).run.detail).toContain("started on proj");
  });

  it("registers an unknown absolute repository path that holds a git checkout", async () => {
    const other = join(tmpdir(), `arise-other-${Date.now()}`, "other-repo");
    mkdirSync(join(other, ".git"), { recursive: true });
    const s = harness(() => ({ start: [{ pipeline: "simple", repo: other, prompt: "go", dedupeKey: "a" }] }));
    const id = (await s.api("POST", "/watches", { watcher: "finder" })).watch.id;
    const r = await s.tick(id);
    expect(r.run.detail).toContain("started on other-repo");
    expect([...s.engine.config.repos.values()].map((x) => x.path)).toContain(other);
  });

  it("reports an unresolvable repository without starting anything", async () => {
    const s = harness(() => ({ start: [{ pipeline: "simple", repo: "/nowhere/at/all", prompt: "x", dedupeKey: "k" }] }));
    const id = (await s.api("POST", "/watches", { watcher: "finder" })).watch.id;
    const r = await s.tick(id);
    expect(r.run.detail).toContain("failed: unknown repository /nowhere/at/all");
    expect(s.engine.store.quests.all()).toHaveLength(0);
    expect(s.engine.store.events.bus(["quest.start"], 0)).toHaveLength(0);
  });

  it("routes entries without a pipeline through the routes as an autonomous request", async () => {
    const s = harness(() => ({ start: [{ prompt: "look into it", dedupeKey: "k" }] }));
    const id = (await s.api("POST", "/watches", { watcher: "finder" })).watch.id;
    expect((await s.tick(id)).run.detail).toContain("started on no repo");
    const quest = s.engine.store.quests.all()[0];
    expect(quest?.pipeline).toBe("simple");
    expect(quest?.repo_id).toBeNull();
    expect(s.engine.store.facts.all(quest?.id ?? "")["route"]).toMatchObject({ by: "static", rule: "0" });
    expect(s.engine.store.facts.all(quest?.id ?? "")["router.mode"]).toBeUndefined();
    expect(s.engine.store.events.bus(["request.received"], 0)[0]?.payload).toMatchObject({
      source: `watch:${id}`,
      mode: "autonomous",
    });
  });

  it("ignores malformed entries", async () => {
    const s = harness(() => ({ start: [{ pipeline: "simple" }, "x", { repo: "proj", prompt: "  " }] }));
    const id = (await s.api("POST", "/watches", { watcher: "finder" })).watch.id;
    expect((await s.tick(id)).run.detail).toBe("silent");
    expect(s.engine.store.quests.all()).toHaveLength(0);
  });
});
