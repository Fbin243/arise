import { expect, test } from "bun:test";
import { type Capability, type StepContext, caps } from "@arise/sdk/plugin";
import { emitAction, factsAction, startAction } from "./data.js";

function ctx(withValue: unknown, impl: unknown): StepContext {
  const set: Record<string, unknown> = {};
  return {
    with: withValue,
    config: {},
    quest: {
      id: "q",
      repoId: "",
      repoPath: "",
      title: "",
      prompt: "",
      ref: null,
      workdir: null,
      pipeline: "p",
      sessionId: null,
      stage: "s",
      fixLoops: 0,
      needsHuman: false,
    },
    step: { id: "a", stage: "a", rules: { fail: false, revise: false, timeout: false } },
    input: undefined,
    entering: true,
    facts: {
      get: (key) => set[key],
      all: () => set,
    },
    steps: {},
    signal: new AbortController().signal,
    use: <I>(cap: Capability<I>): I => {
      if (cap.id === caps.facts.id)
        return {
          set: (key: string, value: unknown) => {
            set[key] = value;
          },
          remove: (key: string) => {
            delete set[key];
          },
        } as I;
      if (cap.id === "kernel") return { render: async (t: string) => t } as I;
      return impl as I;
    },
  };
}

test("core data actions declare schemas and capabilities", () => {
  expect(emitAction.id).toBe("event.emit");
  expect(factsAction.id).toBe("facts.set");
  expect(startAction.id).toBe("pipeline.start");
  expect(emitAction.options.parse({ event: "custom.x" })).toMatchObject({ payload: {} });
  expect(factsAction.options.parse({ values: { a: 1 } })).toHaveProperty("values", { a: 1 });
  expect(startAction.options.parse({ pipeline: "p" })).toHaveProperty("prompt", "");
  expect(emitAction.requires.map((c) => c.id)).toEqual(["events"]);
  expect(factsAction.requires.map((c) => c.id)).toEqual(["facts"]);
  expect(startAction.requires.map((c) => c.id)).toEqual(["pipelines", "kernel"]);
});

test("runs emit, facts.set and pipeline.start", async () => {
  expect(await emitAction.run(ctx({ event: "custom.x", payload: { n: 1 } }, { emit: () => true }))).toEqual({
    kind: "success",
    detail: "custom.x",
    outputs: { emitted: true },
  });
  const factsCtx = ctx({ values: { a: 1, b: 2 } }, {});
  expect(await factsAction.run(factsCtx)).toEqual({ kind: "success", detail: "", outputs: { keys: ["a", "b"] } });
  expect(factsCtx.facts.all()).toEqual({ a: 1, b: 2 });
  expect(caps.pipelines.id).toBe("pipelines");
  expect(await startAction.run(ctx({ pipeline: "p", prompt: "go", facts: { k: 1 } }, { start: async () => "quest-1" }))).toEqual({
    kind: "success",
    detail: "quest-1",
    outputs: { questId: "quest-1" },
  });
});
