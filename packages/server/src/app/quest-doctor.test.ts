import { afterEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { startQuestDoctor, decideDoctor, doctorReport } from "./quest-doctor.js";
import { setup } from "./test-support.js";
import { ModuleHost } from "./module-host.js";

const contexts: ReturnType<typeof setup>[] = [];
afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.engine.shutdown();
});

function fixture(config = "") {
  const ctx = setup({}, undefined, {
    "agents/quest-doctor.yaml": readFileSync(new URL("../../../builtins/assets/code/agents/quest-doctor.yaml", import.meta.url), "utf8"),
    "pipelines/quest-doctor.yaml": readFileSync(
      new URL("../../../builtins/assets/code/pipelines/quest-doctor.yaml", import.meta.url),
      "utf8",
    ),
    ...(config ? { "config.yaml": `configVersion: 1\nmodel: test/default\n${config}` } : {}),
  });
  contexts.push(ctx);
  const id = ctx.engine.life.createQuest(ctx.rt.id, "broken", "simple");
  return { ...ctx, id };
}

test("creates a doctor child for a blocked parent and serializes concurrent duplicate requests", async () => {
  const f = fixture();
  f.engine.life.needsHuman(f.id, "help");
  const [first, second] = await Promise.all([startQuestDoctor(f.engine, f.id), startQuestDoctor(f.engine, f.id)]);
  expect(first.id).toBe(second.id);
  expect(f.engine.store.links.children(f.id, "doctor")).toEqual([first.id]);
  expect(f.engine.store.facts.all(first.id)["doctor.parent"]).toBe(f.id);
  expect(f.engine.store.questEvents.list(f.id).some((e) => e.kind === "doctor.started")).toBe(true);
  expect(doctorReport(f.engine, f.id)[0]?.report).toBeNull();
});

test("rejects unknown, healthy, completed and nested parents", async () => {
  const f = fixture();
  await expect(startQuestDoctor(f.engine, "missing")).rejects.toMatchObject({ status: 404 });
  f.engine.life.setActivity(f.id, "active");
  await expect(startQuestDoctor(f.engine, f.id)).rejects.toMatchObject({ status: 409 });
  f.engine.life.needsHuman(f.id, "help");
  const upstream = f.engine.life.createQuest(f.rt.id, "upstream", "simple");
  f.engine.store.links.add(upstream, f.id, "doctor");
  await expect(startQuestDoctor(f.engine, f.id)).rejects.toMatchObject({ status: 409 });
  f.engine.life.complete(f.id);
  await expect(startQuestDoctor(f.engine, f.id)).rejects.toMatchObject({ status: 409 });
});

test("enforces disabled integration, daily reservation and configured per-run cap", async () => {
  for (const config of ["enabled: false", "dailyCostUsd: 0.5", "maxCostUsd: 0.5"]) {
    const f = fixture(`modules:\n  doctor:\n    ${config}\n`);
    f.engine.life.needsHuman(f.id, "help");
    await expect(startQuestDoctor(f.engine, f.id)).rejects.toMatchObject({ status: config.startsWith("daily") ? 409 : 422 });
  }
});

test("does not allow unrelated doctor decisions or decisions outside the approval gate", async () => {
  const f = fixture();
  await expect(decideDoctor(f.engine, f.id, { child: "other", solution: "s" })).rejects.toMatchObject({ status: 404 });
  const child = f.engine.life.createQuest(f.rt.id, "doctor", "quest-doctor", { parent: f.id, link: "doctor" });
  await expect(decideDoctor(f.engine, f.id, { child, solution: "s" })).rejects.toMatchObject({ status: 409 });
});

test("only approves a solution present in the exact report and records feedback for re-diagnosis", async () => {
  for (const choice of ["solution", "feedback"]) {
    const f = fixture();
    const child = f.engine.life.createQuest(f.rt.id, "doctor", "quest-doctor", { parent: f.id, link: "doctor" });
    f.engine.store.steps.set(child, "diagnose", "success");
    f.engine.store.stepState.setState(child, "diagnose", "succeeded");
    f.engine.store.steps.set(child, "approval", "wait");
    f.engine.store.stepState.setState(child, "approval", "waiting");
    const report = {
      health: "blocked",
      root_cause: "needs sign-off",
      evidence: ["e"],
      solutions: [{ id: "s", summary: "ask user", risk: "none", actions: [] }],
    };
    for (const [field, value] of Object.entries(report)) f.engine.store.outputs.set(child, "diagnose", { attempt: 1, field, value });
    await expect(decideDoctor(f.engine, f.id, { child, solution: "missing" })).rejects.toMatchObject({ status: 422 });
    if (choice === "solution") {
      await decideDoctor(f.engine, f.id, { child, solution: "s" });
      expect(f.engine.store.facts.all(child)["doctor.approved"]).toMatchObject({ solution: "s" });
      expect(f.engine.store.questEvents.list(f.id).some((e) => e.kind === "doctor.approved")).toBe(true);
    } else {
      await decideDoctor(f.engine, f.id, { child, feedback: "inspect policy" });
      expect(f.engine.store.facts.all(child)["doctor.feedback"]).toBe("inspect policy");
      expect(f.engine.store.facts.all(child)["doctor.approved"]).toBeNull();
    }
  }
});

test("doctor admission respects the existing concurrency limit", async () => {
  const f = fixture();
  f.engine.life.needsHuman(f.id, "help");
  for (let i = 0; i < f.rt.config.limits.maxConcurrent; i++) {
    const busy = f.engine.life.createQuest(f.rt.id, `busy ${i}`, "simple");
    f.engine.life.setActivity(busy, "active");
  }
  await expect(startQuestDoctor(f.engine, f.id)).rejects.toMatchObject({
    status: 409,
    message: expect.stringContaining("spare quest slot"),
  });
  expect(f.engine.store.links.children(f.id, "doctor")).toEqual([]);
});

test("automatic diagnosis is opt-in and reuses the child for the same detected reason", async () => {
  const f = fixture("modules:\n  doctor:\n    autoDiagnose: true\n");
  for (let i = 0; i < 3; i++) f.engine.life.needsHuman(f.id, "same refusal");
  await f.engine.recovery.scan();
  const children = f.engine.store.links.children(f.id, "doctor");
  expect(children).toHaveLength(1);
  await f.engine.recovery.scan();
  expect(f.engine.store.links.children(f.id, "doctor")).toEqual(children);
});

test("the bundled doctor integration resolves its pipeline and configuration without user-installed assets", () => {
  const ctx = setup(
    {},
    undefined,
    { "config.yaml": "configVersion: 1\nmodel: test/default\nmodules:\n  doctor:\n    autoDiagnose: true\n" },
    {
      modules: new ModuleHost({ env: () => undefined }),
    },
  );
  contexts.push(ctx);
  expect(ctx.rt.pipeline.registries.pipelines.get("quest-doctor")?.enabled).toBe(true);
  expect(ctx.rt.pipeline.registries.agents.get("quest-doctor")?.value.permissions.workspace).toBe("read");
  expect(ctx.rt.problems.filter((p) => p.includes("doctor"))).toEqual([]);
});

test("HTTP exposes child creation, report reads and scoped decision validation", async () => {
  const f = fixture();
  f.engine.life.needsHuman(f.id, "help");
  const created = await f.app.request(`/api/quests/${f.id}/doctor`, { method: "POST" });
  expect(created.status).toBe(200);
  expect(await created.json()).toHaveProperty("id");
  const reports = await f.app.request(`/api/quests/${f.id}/doctor`);
  expect(reports.status).toBe(200);
  expect(await reports.json()).toHaveLength(1);
  const rejected = await f.app.request(`/api/quests/${f.id}/doctor/decide`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ child: "unrelated", solution: "s" }),
  });
  expect(rejected.status).toBe(404);
});
