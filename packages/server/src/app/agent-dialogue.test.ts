import { afterEach, expect, test } from "bun:test";
import { askAgent, dialogueResult } from "./agent-dialogue.js";
import { setup } from "./test-support.js";
import { readFileSync } from "node:fs";

const advice = readFileSync(new URL("../../../builtins/assets/code/pipelines/agent-dialogue.yaml", import.meta.url), "utf8");

const contexts: ReturnType<typeof setup>[] = [];
afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.engine.close();
});

function fixture() {
  const ctx = setup({}, undefined, { "pipelines/agent-dialogue.yaml": advice });
  contexts.push(ctx);
  const id = ctx.engine.life.createQuest(ctx.rt.id, "original task", "simple");
  const input = { quest: id, agent: "worker", message: "which option?", key: "k" };
  return { ...ctx, id, input };
}

test("does not run a recipient for an unknown caller or agent", async () => {
  const f = fixture();
  await expect(askAgent(f.engine, { ...f.input, quest: "missing" })).rejects.toMatchObject({ status: 404 });
  await expect(askAgent(f.engine, { ...f.input, agent: "missing" })).rejects.toMatchObject({ status: 422 });
});

test("disallows recursive consultations", async () => {
  const f = fixture();
  const upstream = f.engine.life.createQuest(f.rt.id, "upstream", "simple");
  f.engine.store.links.add(upstream, f.id, "dialogue");
  await expect(askAgent(f.engine, f.input)).rejects.toMatchObject({ status: 422 });
});

test("replays an existing request but rejects changed content", async () => {
  const f = fixture();
  const child = f.engine.life.createQuest(f.rt.id, "advice", "simple");
  f.engine.store.links.add(f.id, child, "dialogue");
  f.engine.store.facts.set(child, "dialogue.key", `dialogue:${f.id}:k`);
  f.engine.store.facts.set(child, "dialogue.agent", "worker");
  f.engine.store.facts.set(child, "dialogue.message", "which option?");
  expect(await askAgent(f.engine, f.input)).toEqual({ id: child });
  await expect(askAgent(f.engine, { ...f.input, message: "changed" })).rejects.toMatchObject({ status: 409 });
});

test("only exposes consultation results, not arbitrary quests", () => {
  const f = fixture();
  expect(() => dialogueResult(f.engine, f.id)).toThrow("consultation not found");
  expect(() => dialogueResult(f.engine, "missing")).toThrow("consultation not found");
});

test("serializes duplicate submissions into one new consultation", async () => {
  const f = fixture();
  f.engine.life.setStage(f.id, "build");
  f.engine.life.setActivity(f.id, "active");
  const [first, second] = await Promise.all([askAgent(f.engine, f.input), askAgent(f.engine, f.input)]);
  expect(first.id).toBe(second.id);
  expect(f.engine.store.links.children(f.id, "dialogue")).toEqual([first.id]);
});

test("refuses to queue advice when every quest slot is occupied", async () => {
  const f = fixture();
  const limit = f.engine.config.runtimeOf(f.id).config.limits.maxConcurrent;
  f.engine.life.setActivity(f.id, "active");
  for (let i = 1; i < limit; i++) {
    const busy = f.engine.life.createQuest(f.rt.id, `busy ${i}`, "simple");
    f.engine.life.setActivity(busy, "active");
  }
  await expect(askAgent(f.engine, f.input)).rejects.toMatchObject({ status: 409, message: expect.stringContaining("spare quest slot") });
  expect(f.engine.store.links.children(f.id, "dialogue")).toEqual([]);
});

test("returns a completed recipient answer without changing the caller step", async () => {
  const f = fixture();
  f.engine.life.setActivity(f.id, "active");
  const { id } = await askAgent(f.engine, f.input);
  f.engine.store.outputs.set(id, "answer", { attempt: 1, field: "text", value: "Choose the reversible fix." });
  f.engine.life.complete(id);
  expect(dialogueResult(f.engine, id)).toEqual({ id, state: "done", text: "Choose the reversible fix." });
  expect(f.engine.store.quests.must(f.id).stage).not.toBe("done");
});
