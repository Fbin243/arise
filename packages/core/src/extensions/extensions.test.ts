import { describe, expect, it } from "bun:test";
import { API_VERSION, defineExtension, defineProbe, defineStep, outcome, z } from "@arise/sdk";
import { KindRegistry } from "../engine/kind-registry.js";
import { standardLayers } from "../registry/load.js";
import { loadRegistries } from "../registry/validate.js";
import { RegistryError } from "../registry/load.js";
import { tree } from "../test-support.js";
import { candidateOf, discoverCandidates } from "./discover.js";
import { buildSet } from "./set.js";

const env = (name: string) => ({ PRESENT: "1" })[name];

function good(id = "demo") {
  return defineExtension({
    id,
    apiVersion: API_VERSION,
    steps: { [`${id}.run`]: defineStep({ schema: z.object({}), run: async () => outcome("success") }) },
    probes: { [`${id}.look`]: defineProbe({ schema: z.object({}), run: async () => [] }) },
    events: { [`${id}.done`]: z.object({ n: z.number() }) },
  });
}

function problemsOf(def: ReturnType<typeof defineExtension>, config: Record<string, Record<string, unknown>> = {}) {
  const set = buildSet([candidateOf(def)], config, env);
  const ext = set.list[0];
  return { status: ext?.status, problems: ext?.problems ?? [], set };
}

describe("extension validation", () => {
  it("activates a valid extension and exposes its contributions", () => {
    const { status, set } = problemsOf(good());
    expect(status).toBe("active");
    expect(set.step("demo.run")).toBeDefined();
    expect(set.probe("demo.look")).toBeDefined();
    expect(set.event("demo.done")).toBeDefined();
    const sets = new KindRegistry(set).sets();
    expect(sets.steps.has("demo.run")).toBe(true);
    expect(sets.steps.has("agent")).toBe(true);
  });

  it("disables an extension with a bad apiVersion", () => {
    const { status, problems } = problemsOf(defineExtension({ id: "old", apiVersion: 99 }));
    expect(status).toBe("invalid");
    expect(problems.join("\n")).toContain("apiVersion 99 is not supported");
  });

  it("requires every step, probe and event id to be namespaced", () => {
    const bad = defineExtension({
      id: "demo",
      apiVersion: API_VERSION,
      steps: { run: defineStep({ schema: z.object({}), run: async () => outcome("success") }) },
      probes: { "other.look": defineProbe({ schema: z.object({}), run: async () => [] }) },
      events: { done: z.object({}) },
    });
    const { status, problems } = problemsOf(bad);
    expect(status).toBe("invalid");
    expect(problems).toContain('step "run" must be namespaced "demo.<name>"');
    expect(problems).toContain('probe "other.look" must be namespaced "demo.<name>"');
    expect(problems).toContain('event "done" must be namespaced "demo.<name>"');
  });

  it("rejects duplicate ids across contribution kinds and duplicate extensions", () => {
    const clash = defineExtension({
      id: "demo",
      apiVersion: API_VERSION,
      steps: { "demo.x": defineStep({ schema: z.object({}), run: async () => outcome("success") }) },
      events: { "demo.x": z.object({}) },
    });
    expect(problemsOf(clash).problems).toContain('duplicate id "demo.x" used by more than one contribution');
    const set = buildSet([candidateOf(good()), candidateOf(good())], {}, env);
    expect(set.list).toHaveLength(1);
    expect(set.list[0]?.status).toBe("invalid");
    expect(set.list[0]?.problems).toContain('duplicate extension id "demo"');
  });

  it("reports missing required env", () => {
    const def = defineExtension({ id: "needy", apiVersion: API_VERSION, requiredEnv: ["PRESENT", "ABSENT"] });
    const { status, problems } = problemsOf(def);
    expect(status).toBe("invalid");
    expect(problems).toEqual(["missing env: ABSENT"]);
  });

  it("parses config against the schema and reports bad values", () => {
    const def = defineExtension({
      id: "cfg",
      apiVersion: API_VERSION,
      configSchema: z.object({ limit: z.number().default(3) }),
    });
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

  it("lets a later source override an earlier extension with the same id", () => {
    const set = buildSet([candidateOf(good(), "bundled"), candidateOf(good(), "user")], {}, env);
    expect(set.list).toHaveLength(1);
    expect(set.list[0]?.source).toBe("user");
    expect(set.list[0]?.status).toBe("active");
  });
});

describe("pipeline validation against extensions", () => {
  const files = {
    "bots/b.yaml": "model: m\n",
    "pipelines/p.yaml": [
      "steps:",
      "  - { id: a, kind: demo.run }",
      "  - { id: w, kind: wait, needs: [a], until: { event: demo.done }, poll: { every: 30s, probe: demo.look } }",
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

  it("accepts steps, probes and events of an active extension", () => {
    expect(check(buildSet([candidateOf(good())], {}, env))).toEqual([]);
  });

  it("rejects them with clear messages when the extension is missing", () => {
    const problems = check(buildSet([], {}, env));
    expect(problems).toContain('pipeline p step a: unknown step kind "demo.run": extension "demo" is not installed');
    expect(problems).toContain('pipeline p step w: unknown event "demo.done": extension "demo" is not installed');
    expect(problems).toContain('pipeline p step w: unknown probe "demo.look": extension "demo" is not installed');
  });

  it("rejects them when the extension is disabled or invalid", () => {
    const disabled = check(buildSet([candidateOf(good())], { demo: { enabled: false } }, env));
    expect(disabled).toContain('pipeline p step a: unknown step kind "demo.run": extension "demo" is disabled');
    const old = defineExtension({ id: "demo", apiVersion: 7 });
    const invalid = check(buildSet([candidateOf(old)], {}, env));
    expect(invalid.join("\n")).toContain('extension "demo" is invalid (apiVersion 7 is not supported');
  });

  it("validates step options against the step schema", () => {
    const strict = defineExtension({
      id: "demo",
      apiVersion: API_VERSION,
      steps: { "demo.run": defineStep({ schema: z.object({ n: z.number() }), run: async () => outcome("success") }) },
    });
    const problems = check(buildSet([candidateOf(strict)], {}, env));
    expect(problems.join("\n")).toContain("pipeline p step a: with n:");
  });
});

describe("extension discovery", () => {
  it("loads a TypeScript extension from a directory and resolves @arise/sdk", async () => {
    const root = tree({
      "greeter/index.ts": [
        'import { API_VERSION, defineExtension, z } from "@arise/sdk";',
        'export const extension = defineExtension({ id: "greeter", apiVersion: API_VERSION, events: { "greeter.said": z.object({}) } });',
      ].join("\n"),
      "broken/index.ts": "export const extension = 42;\n",
      "throws/index.ts": 'throw new Error("kaput");\n',
      "mismatch/index.ts":
        'import { API_VERSION, defineExtension } from "@arise/sdk";\nexport const extension = defineExtension({ id: "other", apiVersion: API_VERSION });\n',
      "notes/readme.md": "no entry point",
    });
    const found = await discoverCandidates(root, "user");
    expect(found.map((c) => c.id).sort()).toEqual(["broken", "greeter", "mismatch", "throws"]);
    const set = buildSet(found, {}, env);
    expect(set.get("greeter")?.status).toBe("active");
    expect(set.get("broken")?.problems[0]).toContain('must export "extension"');
    expect(set.get("throws")?.problems[0]).toContain("kaput");
    expect(set.get("mismatch")?.problems.join("\n")).toContain('must equal its directory name "mismatch"');
  });

  it("returns nothing for a missing directory", async () => {
    expect(await discoverCandidates("/definitely/not/here", "user")).toEqual([]);
  });
});
