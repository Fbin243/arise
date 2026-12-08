import { expect, test } from "bun:test";
import { setup } from "./test-support.js";
import { bindStepChat, chatHistory, submitChat } from "./step-chat.js";
import { mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { QuestService } from "./quest-service.js";
import { createEnv } from "./env.js";
import { ModuleHost } from "./module-host.js";

const STRUCTURED = `id: structured
steps:
  - id: build
    uses: agent
    with:
      agent: worker
      prompt: build
      outputs:
        type: object
        properties:
          text:
            type: string
        required: [text]
  - id: gate
    needs: [build]
    uses: approval
    with:
      message: "{{steps.build.outputs.text}}"
      preview: "Screenshot for {{steps.build.outputs.text}}"
  - id: finish
    needs: [gate]
    uses: channel.send
    with:
      message: "{{steps.build.outputs.text}}"
`;

async function gated() {
  const t = setup({ replies: { worker: ['{"text":"original"}', "because", '{"text":"improved"}'] } }, undefined, {
    "pipelines/structured.yaml": STRUCTURED,
  });
  const id = await t.engine.commands.start(t.rt.name, "task", { pipeline: "structured" });
  await t.rt.dispatcher.idle();
  return { ...t, id };
}

async function pump(t: Awaited<ReturnType<typeof gated>>) {
  await t.engine.worker.tick(Date.now() + 5000);
  await t.engine.worker.idle();
}

test("gate discuss → Apply → approve reuses the session, charges cost and only replaces outputs on Apply", async () => {
  const t = await gated();
  const sessionIds: (string | undefined)[] = [];
  const run = t.fake.agent.runAgent.bind(t.fake.agent);
  t.fake.agent.runAgent = (req) => {
    sessionIds.push(req.sessionId);
    return run(req);
  };
  const request = submitChat(t.engine, t.id, { text: "why?" });
  expect(request.step).toBe("build");
  await expect(t.engine.commands.decide(t.id, "approve")).rejects.toThrow("queued agent chat");
  await pump(t);
  expect(t.engine.store.outputs.field(t.id, "build", "text")).toBe("original");
  expect(t.engine.store.stepState.state(t.id, "gate")).toBe("needs_human");
  expect(chatHistory(t.engine, t.id).items.map((item) => item.kind)).toEqual(["chat.user", "chat.reply"]);
  submitChat(t.engine, t.id, { text: "", apply: true });
  await pump(t);
  expect(sessionIds).toEqual([`s-${t.id}`, `s-${t.id}`]);
  expect(t.engine.store.outputs.field(t.id, "build", "text")).toBe("improved");
  expect(t.engine.queries.steps(t.id).find((step) => step.id === "gate")).toMatchObject({
    approvalText: "improved",
    approvalPreview: "Screenshot for improved",
  });
  expect(t.fake.notes.some((note) => note.text.includes("Screenshot for"))).toBe(false);
  expect(t.engine.store.stepState.state(t.id, "gate")).toBe("needs_human");
  expect(t.engine.store.costs.ofQuest(t.id)).toBeCloseTo(0.3);
  expect(chatHistory(t.engine, t.id).items.some((item) => item.kind === "chat.applied")).toBe(true);
  await t.engine.commands.decide(t.id, "approve");
  await t.rt.dispatcher.idle();
  expect(t.engine.store.quests.must(t.id).completed).toBe(1);
  expect(t.engine.queries.steps(t.id).find((step) => step.id === "gate")?.approvalPreview).toBeUndefined();
  expect(t.fake.notes.at(-1)?.text).toBe("improved");
  expect(() => submitChat(t.engine, t.id, { text: "after done" })).toThrow("terminal");
  t.engine.close();
});

test("history validates ownership and pagination, and provider failures are durable without advancing the gate", async () => {
  const t = await gated();
  expect(() => chatHistory(t.engine, "missing")).toThrow("quest not found");
  expect(() => chatHistory(t.engine, t.id, "gate")).toThrow("no agent session");
  expect(() => submitChat(t.engine, t.id, { step: "gate", text: "", apply: true })).toThrow("no agent session");
  t.fake.agent.runAgent = () => Promise.reject(new Error("provider unavailable"));
  submitChat(t.engine, t.id, { text: "hi" });
  await pump(t);
  expect(chatHistory(t.engine, t.id).items.at(-1)?.text).toContain("provider unavailable");
  expect(t.engine.store.stepState.mark(t.id, "@quest", "chat.pending")).toBe(0);
  for (let n = 0; n < 100; n++)
    t.engine.life.event(t.id, "chat.reply", JSON.stringify({ step: "build", text: String(n), request: "seed" }));
  const page = chatHistory(t.engine, t.id);
  expect(page.items).toHaveLength(50);
  expect(page.before).not.toBeNull();
  expect(chatHistory(t.engine, t.id, "build", page.before ?? undefined).items).toHaveLength(50);
  t.engine.close();
});

test("queued turns survive handler rebinding, stay FIFO and do not duplicate settled requests", async () => {
  const t = await gated();
  const first = submitChat(t.engine, t.id, { text: "first" });
  submitChat(t.engine, t.id, { text: "second" });
  bindStepChat(t.engine);
  await pump(t);
  expect(t.fake.prompts.slice(1).map((entry) => entry.prompt)).toEqual(["first", "second"]);
  t.engine.worker.enqueue({
    kind: "quest.step.chat",
    payload: { quest: t.id, step: "build", request: first.request, text: "first", apply: false },
  });
  await pump(t);
  expect(t.fake.prompts).toHaveLength(3);
  expect(t.engine.store.stepState.mark(t.id, "@quest", "chat.pending")).toBe(0);
  t.engine.close();
});

test("HTTP chat exposes bounded history and rejects empty text, unknown quests and Apply on unstructured steps", async () => {
  const t = setup();
  const id = await t.engine.commands.start(t.rt.name, "task", { pipeline: "simple" });
  await t.rt.dispatcher.idle();
  const url = `/api/quests/${id}/chat`;
  expect((await t.app.request(url)).status).toBe(200);
  expect((await t.app.request("/api/quests/unknown/chat")).status).toBe(404);
  expect((await t.app.request(url, { method: "POST", headers: { "content-type": "application/json" }, body: '{"text":""}' })).status).toBe(
    400,
  );
  expect(
    (await t.app.request(`${url}/apply`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status,
  ).toBe(409);
  expect(
    (await t.app.request(url, { method: "POST", headers: { "content-type": "application/json" }, body: '{"text":"why?"}' })).status,
  ).toBe(202);
  await t.engine.worker.tick(Date.now() + 5000);
  expect(chatHistory(t.engine, id).items).toHaveLength(2);
  t.engine.close();
});

test("messages queued during a running step wait for its turn to finish and keep their submission order", async () => {
  const yaml =
    "id: simple\nsteps:\n  - id: build\n    uses: agent\n    with: {agent: worker, prompt: build}\n  - id: follow\n    needs: [build]\n    uses: agent\n    with: {agent: worker, prompt: follow}\n  - id: gate\n    needs: [follow]\n    uses: approval\n";
  const t = setup({ replies: { worker: ["original", "first answer", "second answer", "follow output"] } }, undefined, {
    "pipelines/simple.yaml": yaml,
  });
  const run = t.fake.agent.runAgent.bind(t.fake.agent);
  let release: () => void = () => undefined;
  let entered: () => void = () => undefined;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let calls = 0;
  t.fake.agent.runAgent = async (req) => {
    if (calls++ === 0) {
      entered();
      await held;
    }
    return run(req);
  };
  const id = await t.engine.commands.start(t.rt.name, "task", { pipeline: "simple" });
  await started;
  submitChat(t.engine, id, { text: "first" });
  submitChat(t.engine, id, { text: "second" });
  await t.engine.worker.tick();
  expect(calls).toBe(1);
  release();
  await t.rt.dispatcher.idle();
  await t.engine.worker.tick(Date.now() + 5000);
  await t.rt.dispatcher.idle();
  expect(t.fake.prompts.slice(1).map((entry) => entry.prompt)).toEqual(["first", "second", "follow"]);
  expect(t.engine.store.outputs.field(id, "build", "text")).toBe("original");
  t.engine.close();
});

test("queued conversations and their session IDs survive a daemon restart", async () => {
  const dbPath = join(mkdtempSync(join(tmpdir(), "arise-chat-")), "state.db");
  const t = setup({}, undefined, {}, { dbPath });
  const id = await t.engine.commands.start(t.rt.name, "task", { pipeline: "simple" });
  await t.rt.dispatcher.idle();
  submitChat(t.engine, id, { text: "after restart" });
  t.engine.close();
  const restarted = new QuestService({
    dbPath,
    ports: t.fake.ports,
    channels: [t.fake.channel],
    home: t.home,
    stopFile: join(t.dir, "STOP"),
    env: createEnv(),
    runtimes: () => t.fake.runtimeRegistry,
  });
  restarted.addRepo(t.repo);
  await restarted.worker.tick(Date.now() + 5000);
  expect(chatHistory(restarted, id).items.map((entry) => entry.kind)).toEqual(["chat.user", "chat.reply"]);
  expect(restarted.store.stepState.mark(id, "@quest", "chat.pending")).toBe(0);
  restarted.close();
});

test("exhausted budgets refuse new chat and queued errors preserve previous outputs", async () => {
  const t = await gated();
  const limits = t.rt.pipeline.engineDeps.config.limits;
  limits.maxCostPerQuestUsd = 0.1;
  expect(() => submitChat(t.engine, t.id, { text: "why?" })).toThrow("cost");
  limits.maxCostPerQuestUsd = 10;
  submitChat(t.engine, t.id, { text: "why?" });
  limits.maxCostPerQuestUsd = 0.1;
  await pump(t);
  expect(chatHistory(t.engine, t.id).items.at(-1)?.kind).toBe("chat.error");
  expect(t.engine.store.outputs.field(t.id, "build", "text")).toBe("original");
  expect(t.fake.prompts).toHaveLength(1);
  t.engine.close();
});

test("built-in planning discussions refresh plan text on Apply without consuming revision rounds", async () => {
  const yaml = "id: planning\nsteps:\n  - id: draft\n    uses: arise/code:code.plan\n    with:\n      agent: worker\n";
  const t = setup(
    { replies: { worker: ["PLAN:\noriginal", "because", "PLAN:\nupdated"] } },
    undefined,
    { "pipelines/planning.yaml": yaml },
    { modules: new ModuleHost({ env: () => undefined }) },
  );
  const id = await t.engine.commands.start(t.rt.name, "task", { pipeline: "planning" });
  await t.rt.dispatcher.idle();
  expect(t.engine.store.facts.all(id)["plan.state"]).toBe("approval");
  submitChat(t.engine, id, { text: "why?" });
  await t.engine.worker.tick(Date.now() + 5000);
  expect(t.engine.store.facts.all(id)["plan.text"]).toBe("original");
  submitChat(t.engine, id, { text: "", apply: true });
  await t.engine.worker.tick(Date.now() + 5000);
  expect(t.engine.store.facts.all(id)["plan.text"]).toBe("updated");
  expect(t.engine.store.facts.all(id)["plan.state"]).toBe("approval");
  expect(t.engine.store.facts.all(id)["plan.revisionRounds"]).toBeUndefined();
  await t.engine.commands.decide(id, "approve");
  await t.rt.dispatcher.idle();
  expect(t.engine.store.outputs.field(id, "draft", "text")).toBe("updated");
  expect(t.engine.store.quests.must(id).completed).toBe(1);
  t.engine.close();
});
