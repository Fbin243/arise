import { expect, spyOn, test } from "bun:test";
import { JOB_WATCH, STEP_WATCH, waitKey } from "@arise/core";
import { setup } from "./test-support.js";

const PIPELINE = [
  "steps:",
  "  - id: recover",
  "    when: 'input.given == true'",
  "    uses: script",
  "    with: { run: recover.sh }",
  "  - id: poll",
  "    needs: [recover]",
  "    uses: script",
  "    maxWait: 3h",
  "    with: { run: poll.sh, every: 60s }",
  "    on: { fail: { goto: recover, maxLoops: 1 } }",
].join("\n");

function fixture() {
  let now = Date.now();
  const clock = spyOn(Date, "now").mockImplementation(() => now);
  let result = "wait";
  const calls: string[] = [];
  const s = setup(
    {
      script: (args) => {
        calls.push(args.path);
        if (args.path.endsWith("recover.sh")) result = "success";
        return { stdout: JSON.stringify({ outcome: result }) };
      },
    },
    undefined,
    { "pipelines/poll.yaml": PIPELINE },
  );
  return {
    ...s,
    calls,
    resolve: (outcome: "success" | "fail") => {
      result = outcome;
    },
    tick: async (ms: number) => {
      now += ms;
      await s.engine.worker.tick();
      await s.engine.automation.watches.idle();
      await s.rt.dispatcher.idle();
    },
    close: () => {
      s.engine.close();
      clock.mockRestore();
    },
  };
}

async function start(s: ReturnType<typeof fixture>) {
  const id = await s.engine.commands.start(s.rt.id, "poll until resolved", { pipeline: "poll" });
  await s.rt.dispatcher.idle();
  const watch = s.engine.store.watches.byKey(waitKey(id, "poll"));
  expect(watch).toMatchObject({ watcherId: STEP_WATCH, status: "active", everyMs: 60_000 });
  if (watch === undefined) throw new Error("missing step watch");
  expect(s.engine.store.steps.list(id).find((step) => step.step_id === "poll")?.status).toBe("wait");
  expect(s.engine.store.jobs.byDedupe(`watch:${watch.id}`)).toMatchObject({ kind: JOB_WATCH, runAt: Date.now() + 60_000 });
  return { id, watch };
}

test("GET /api/watches/:id recognizes an active daemon-owned step watch and reports healthy", async () => {
  const s = fixture();
  try {
    const { watch } = await start(s);
    const response = await s.app.request(`/api/watches/${watch.id}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ watcherKnown: true, status: "active", health: { state: "ok", detail: "healthy" } });
  } finally {
    s.close();
  }
});

test("scheduled step watches keep polling after wait, then complete and remove their job", async () => {
  const s = fixture();
  try {
    const { id, watch } = await start(s);
    await s.tick(59_999);
    expect(s.calls).toHaveLength(1);
    await s.tick(1);
    expect(s.calls).toHaveLength(2);
    expect(s.engine.store.watches.must(watch.id)).toMatchObject({ status: "active", runs: 1 });
    expect(s.engine.store.jobs.byDedupe(`watch:${watch.id}`)).toMatchObject({ kind: JOB_WATCH, runAt: Date.now() + 60_000 });
    expect(s.engine.store.steps.list(id).find((step) => step.step_id === "poll")?.status).toBe("wait");
    await s.tick(60_000);
    expect(s.calls).toHaveLength(3);
    s.resolve("success");
    await s.tick(60_000);
    expect(s.engine.store.watches.must(watch.id)).toMatchObject({ status: "stopped", stopReason: "step left waiting", runs: 3 });
    expect(s.engine.store.watches.runs(watch.id)).toHaveLength(3);
    expect(s.engine.store.watches.runs(watch.id).every((run) => run.status === "success")).toBe(true);
    expect(s.engine.store.steps.list(id).find((step) => step.step_id === "poll")?.status).toBe("success");
    expect(s.engine.store.quests.must(id).completed).toBe(1);
    expect(s.engine.store.jobs.byDedupe(`watch:${watch.id}`)).toBeUndefined();
    const calls = s.calls.length;
    await s.tick(60_000);
    expect(s.calls).toHaveLength(calls);
    expect(s.engine.store.watches.must(watch.id).runs).toBe(3);
  } finally {
    s.close();
  }
});

test("scheduled wait then fail reaches on.fail and stops polling after routing", async () => {
  const s = fixture();
  try {
    const { id, watch } = await start(s);
    s.resolve("fail");
    await s.tick(60_000);
    expect(s.calls.some((file) => file.endsWith("recover.sh"))).toBe(true);
    expect(s.engine.store.steps.list(id).find((step) => step.step_id === "recover")?.status).toBe("success");
    expect(s.engine.store.quests.must(id)).toMatchObject({ completed: 1, fix_loops: 1 });
    expect(s.engine.store.watches.must(watch.id)).toMatchObject({ status: "stopped", stopReason: "step left waiting", runs: 1 });
    expect(s.engine.store.watches.runs(watch.id)[0]).toMatchObject({ status: "success" });
    expect(s.engine.store.jobs.byDedupe(`watch:${watch.id}`)).toBeUndefined();
    const calls = s.calls.length;
    await s.tick(60_000);
    expect(s.calls).toHaveLength(calls);
    expect(s.engine.store.watches.must(watch.id).runs).toBe(1);
  } finally {
    s.close();
  }
});
