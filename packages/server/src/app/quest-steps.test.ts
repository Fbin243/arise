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
