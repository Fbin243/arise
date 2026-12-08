import { expect, test } from "bun:test";
import { questSteps } from "./quest-steps.js";
import { setup } from "./test-support.js";

test("step responses expose revise for routing, loops and stored outcome projections", async () => {
  const { engine, rt } = setup({}, undefined, {
    "pipelines/revision.yaml":
      "steps:\n  - id: work\n    uses: script\n    with: { shell: work }\n    on:\n      revise: { goto: work, maxLoops: 2 }\n  - id: next\n    uses: script\n    with: { shell: next }\n    needs: [work]\n",
  });
  const id = rt.dispatcher.quest(rt.id, "revise", "revision");
  await rt.dispatcher.idle();
  engine.store.steps.set(id, "work", "changes", "try again");
  engine.store.stepState.bumpLoop(id, "work", "revise");
  engine.store.stepState.bumpLoop(id, "work", "revise");
  engine.store.steps.set(id, "orphan", "changes", "removed");
  const rows = questSteps(engine, id);
  expect(rows.find((row) => row.id === "work")).toMatchObject({
    on: { revise: "work" },
    status: "revise",
    loops: { fail: 0, revise: 2, timeout: 0 },
  });
  expect(rows.find((row) => row.id === "orphan")?.status).toBe("revise");
  expect(engine.queries.detail(id)?.progress).toContainEqual({ id: "work", status: "revise" });
});

test("step responses list the sessions that ran each step", async () => {
  const { engine, rt } = setup({}, undefined, {
    "pipelines/two.yaml":
      "steps:\n  - id: first\n    uses: script\n    with: { shell: a }\n  - id: second\n    uses: script\n    with: { shell: b }\n    needs: [first]\n",
  });
  const id = rt.dispatcher.quest(rt.id, "sessions", "two");
  await rt.dispatcher.idle();
  engine.store.stepState.setSession(id, "first", "s1");
  engine.store.costs.add({ questId: id, agent: "w", usd: 1, tokens: 1, step: "first", sessionId: "s2" });
  engine.store.costs.add({ questId: id, agent: "w", usd: 1, tokens: 1, step: "first", sessionId: "s1" });
  const rows = questSteps(engine, id);
  expect(rows.find((row) => row.id === "first")?.sessionIds).toEqual(["s1", "s2"]);
  expect(rows.find((row) => row.id === "second")?.sessionIds).toEqual([]);
});
