import { describe, expect, it } from "bun:test";
import { API_VERSION, type Module, defineWatcher, defineAction, outcome, z } from "@arise/sdk";
import { ActionRegistry as KindRegistry } from "../actions/registry.js";
import { standardLayers } from "../registry/load.js";
import { loadRegistries } from "../registry/validate.js";
import { RegistryError } from "../registry/load.js";
import { tree } from "../test-support.js";
import { buildSet, candidateOf } from "./set.js";

const env = (name: string) => ({ PRESENT: "1" })[name];

function good(id = "demo"): Module {
  return {
    id,
    apiVersion: API_VERSION,
    actions: [defineAction({ id: `${id}.run`, options: z.object({}), run: async () => outcome("success") })],
    watchers: [defineWatcher({ id: `${id}.look`, options: z.object({}), run: async (ctx) => ({ events: [], state: ctx.state }) })],
    events: { [`${id}.done`]: z.object({ n: z.number() }) },
  };
}

function problemsOf(def: Module, config: Record<string, Record<string, unknown>> = {}) {
  const set = buildSet([candidateOf(def)], config, env);
  const ext = set.list[0];
  return { status: ext?.status, problems: ext?.problems ?? [], set };
}

it("validates module action and watch options statically beside templates", () => {
  const options = z.object({ count: z.number(), mode: z.literal("safe") }).strict();
  const { set } = problemsOf({
    id: "demo",
    apiVersion: API_VERSION,
    actions: [defineAction({ id: "demo.run", options, run: async () => outcome("success") })],
    watchers: [defineWatcher({ id: "demo.look", options, run: async (ctx) => ({ events: [], state: ctx.state }) })],
  });
  const home = tree({
    "config.yaml": "configVersion: 1\n",
    "pipelines/p.yaml":
      'steps:\n  - { id: a, uses: demo.run, with: { count: "{{ input.n }}", mode: unsafe } }\n  - id: w\n    uses: wait\n    with:\n      triggers: [{ when: custom.ready, then: { uses: wait.resolve, with: { outcome: success } } }]\n      watch: { uses: demo.look, with: { count: "{{ input.n }}", mode: safe, typo: true } }\n',
  });
  let caught: unknown;
  try {
    loadRegistries(standardLayers(home, null, "/nonexistent"), {}, new KindRegistry(set).sets());
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(RegistryError);
  if (!(caught instanceof RegistryError)) return;
  expect(caught.problems.join()).toContain("with mode");
  expect(caught.problems.join()).toContain("watch.with typo");
  expect(caught.problems.join()).not.toContain("with count");
  expect(caught.diagnostics[1]?.path).toBe("steps.w.with.watch.with.typo");
});

describe("integration validation", () => {
  it("activates a valid integration and exposes its contributions", () => {
    const { status, set } = problemsOf(good());
    expect(status).toBe("active");
    expect(set.action("demo.run")).toBeDefined();
    expect(set.watcher("demo.look")).toBeDefined();
    expect(set.event("demo.done")).toBeDefined();
    const sets = new KindRegistry(set).sets();
    expect(sets.actions.has("demo.run")).toBe(true);
    expect(sets.actions.has("agent")).toBe(true);
  });

  it("disables an integration with a bad apiVersion", () => {
    const { status, problems } = problemsOf({ id: "old", apiVersion: 99 });
    expect(status).toBe("invalid");
    expect(problems.join("\n")).toContain("apiVersion 99 is not supported");
  });

  it("requires every step, probe and event id to be namespaced", () => {
    const bad: Module = {
      id: "demo",
      apiVersion: API_VERSION,
      actions: [defineAction({ id: "run", options: z.object({}), run: async () => outcome("success") })],
      watchers: [defineWatcher({ id: "other.look", options: z.object({}), run: async (ctx) => ({ events: [], state: ctx.state }) })],
      events: { done: z.object({}) },
    };
    const { status, problems } = problemsOf(bad);
    expect(status).toBe("invalid");
    expect(problems).toContain('action "run" must be namespaced "demo.<name>"');
    expect(problems).toContain('watcher "other.look" must be namespaced "demo.<name>"');
    expect(problems).toContain('event "done" must be namespaced "demo.<name>"');
  });

  it("rejects duplicate ids across contribution kinds and duplicate integrations", () => {
    const clash: Module = {
      id: "demo",
      apiVersion: API_VERSION,
      actions: [defineAction({ id: "demo.x", options: z.object({}), run: async () => outcome("success") })],
      events: { "demo.x": z.object({}) },
    };
    expect(problemsOf(clash).problems).toContain('duplicate id "demo.x" used by more than one contribution');
    const set = buildSet([candidateOf(good()), candidateOf(good())], {}, env);
    expect(set.list).toHaveLength(1);
    expect(set.list[0]?.status).toBe("invalid");
    expect(set.list[0]?.problems).toContain('duplicate module id "demo"');
  });

  it("reports missing required env", () => {
    const def: Module = { id: "needy", apiVersion: API_VERSION, requiredEnv: ["PRESENT", "ABSENT"] };
    const { status, problems } = problemsOf(def);
    expect(status).toBe("invalid");
    expect(problems).toEqual(["missing env: ABSENT"]);
  });

  it("parses config against the schema and reports bad values", () => {
    const def: Module = {
      id: "cfg",
      apiVersion: API_VERSION,
      configSchema: z.object({ limit: z.number().default(3) }),
    };
    const ok = buildSet([candidateOf(def)], { cfg: {} }, env).list[0];
    expect(ok?.config).toEqual({ limit: 3 });
    const bad = buildSet([candidateOf(def)], { cfg: { limit: "many" } }, env).list[0];
    expect(bad?.status).toBe("invalid");
    expect(bad?.problems.join("\n")).toContain("config limit:");
  });

  it("disables by config without problems", () => {
    const { status, problems } = problemsOf(good(), { demo: { enabled: false } });
    expect(status).toBe("disabled");
    expect(problems).toEqual([]);
  });
});

describe("pipeline validation against integrations", () => {
  const files = {
    "agents/b.yaml": "model: m\n",
    "pipelines/p.yaml": [
      "steps:",
      "  - id: a",
      "    uses: demo.run",
      "    with: {}",
      "  - id: w",
      "    needs:",
      "      - a",
      "    uses: wait",
      "    with:",
      "      watch:",
      "        uses: demo.look",
      "        with: {}",
      "        every: 30s",
      "      triggers:",
      "        - when: demo.done",
      "          then:",
      "            uses: wait.resolve",
      "            with:",
      "              outcome: success",
    ].join("\n"),
  };

  function check(set: ReturnType<typeof buildSet>): string[] {
    try {
      loadRegistries(standardLayers(tree(files), null), {}, new KindRegistry(set).sets());
    } catch (e) {
      if (e instanceof RegistryError) return e.problems;
      throw e;
    }
    return [];
  }

  it("accepts steps, probes and events of an active integration", () => {
    expect(check(buildSet([candidateOf(good())], {}, env))).toEqual([]);
  });

  it("rejects them with clear messages when the integration is missing", () => {
    const problems = check(buildSet([], {}, env));
    expect(problems).toContain('pipeline p step a: unknown action "demo.run": module "demo" is not installed');
    expect(problems).toContain('pipeline p step w: unknown event "demo.done": module "demo" is not installed');
    expect(problems).toContain('pipeline p step w: unknown watcher "demo.look": module "demo" is not installed');
  });

  it("rejects them when the integration is disabled or invalid", () => {
    const disabled = check(buildSet([candidateOf(good())], { demo: { enabled: false } }, env));
    expect(disabled).toContain('pipeline p step a: unknown action "demo.run": module "demo" is disabled');
    const old: Module = { id: "demo", apiVersion: 7 };
    const invalid = check(buildSet([candidateOf(old)], {}, env));
    expect(invalid.join("\n")).toContain('module "demo" is invalid (apiVersion 7 is not supported');
  });

  it("validates step options against the step schema", () => {
    const strict: Module = {
      id: "demo",
      apiVersion: API_VERSION,
      actions: [defineAction({ id: "demo.run", options: z.object({ n: z.number() }), run: async () => outcome("success") })],
    };
    const problems = check(buildSet([candidateOf(strict)], {}, env));
    expect(problems.join("\n")).toContain("pipeline p step a: with n:");
  });
});
