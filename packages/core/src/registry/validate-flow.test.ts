import { expect, test } from "bun:test";
import { tree } from "../test-support.js";
import { RegistryError, standardLayers } from "./load.js";
import { loadRegistries } from "./validate.js";

const AGENT = { "agents/worker.yaml": "model: test/a\n" };

function problems(files: Record<string, string>): string {
  try {
    loadRegistries(standardLayers(tree({ "config.yaml": "configVersion: 2\n", ...AGENT, ...files }), null));
  } catch (e) {
    if (e instanceof RegistryError) return e.problems.join("\n");
    throw e;
  }
  return "";
}

const CHILD = { "pipelines/child.yaml": "steps:\n  - { id: work, uses: channel.send, with: { message: hi } }\n" };

test("accepts a map over an upstream list and a call to an existing pipeline", () => {
  const files = {
    ...CHILD,
    "pipelines/parent.yaml": [
      "steps:",
      "  - { id: topics, uses: facts.set, with: { values: { a: 1 } } }",
      "  - id: each",
      "    needs: [topics]",
      "    uses: pipeline.call",
      "    map: { over: steps.topics.outputs.list, maxParallel: 2 }",
      "    maxWait: 10m",
      "    with: { pipeline: child, prompt: '{{ item }}' }",
      "on:",
      "  cancel:",
      "    - { id: undo, uses: channel.send, with: { message: undone } }",
    ].join("\n"),
  };
  expect(problems(files)).toBe("");
});

test("rejects maps over agents, waits and steps the map does not depend on", () => {
  const out = problems({
    "pipelines/p.yaml": [
      "steps:",
      "  - { id: a, uses: facts.set, with: { values: { x: 1 } } }",
      "  - { id: b, uses: agent, map: { over: facts.list }, with: { agent: worker } }",
      "  - { id: c, uses: approval, map: { over: facts.list }, with: { message: ok } }",
      "  - { id: d, uses: channel.send, map: { over: steps.a.outputs.list }, with: { message: x } }",
    ].join("\n"),
  });
  expect(out).toContain("step b: map cannot fan out an agent step");
  expect(out).toContain("step c: map cannot fan out a approval step");
  expect(out).toContain("step d: map.over reads steps.a but the step does not need it");
});

test("rejects a call to a missing or disabled pipeline and pipelines that call each other in a cycle", () => {
  const out = problems({
    "pipelines/a.yaml": "steps:\n  - { id: s, uses: pipeline.call, with: { pipeline: b } }\n",
    "pipelines/b.yaml": "steps:\n  - { id: s, uses: pipeline.call, with: { pipeline: a } }\n",
    "pipelines/c.yaml": "steps:\n  - { id: s, uses: pipeline.call, with: { pipeline: ghost } }\n",
    "pipelines/d.yaml": "steps:\n  - { id: s, uses: pipeline.call, with: { pipeline: off } }\n",
    "pipelines/off.yaml": "enabled: false\nsteps:\n  - { id: s, uses: channel.send, with: { message: x } }\n",
  });
  expect(out).toContain('step s: unknown pipeline "ghost"');
  expect(out).toContain('step s: pipeline "off" is disabled');
  expect(out).toContain("pipelines call each other in a cycle: a -> b -> a");
});

test("keeps compensation steps non interactive and uniquely named", () => {
  const out = problems({
    "pipelines/p.yaml": [
      "steps:",
      "  - { id: a, uses: channel.send, with: { message: x } }",
      "on:",
      "  cancel:",
      "    - { id: a, uses: channel.send, with: { message: x } }",
      "    - { id: w, uses: wait, with: { triggers: [{ when: custom.x, then: { uses: wait.resolve, with: { outcome: success } } }] } }",
      "    - { id: c, uses: pipeline.call, with: { pipeline: p } }",
    ].join("\n"),
  });
  expect(out).toContain("on.cancel a: duplicate step id");
  expect(out).toContain("on.cancel w: a compensation step cannot use wait");
  expect(out).toContain("on.cancel c: a compensation step cannot use pipeline.call");
});

test("pipeline.call is not available from a trigger then", () => {
  const out = problems({
    ...CHILD,
    "triggers/t.yaml": "when: custom.x\nthen: { uses: pipeline.call, with: { pipeline: child } }\n",
  });
  expect(out).toContain("pipeline.call needs a parent quest");
});
