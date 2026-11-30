import { expect, test } from "bun:test";
import { tree } from "../test-support.js";
import { standardLayers } from "./load.js";
import { cronJob } from "../__tests__/automation.js";
import { webhookDef } from "../__tests__/automation.js";
import { PipelineSchema } from "./schemas/pipeline.js";
import { loadRegistries, validateCron, validatePipeline, validateRegistries, validateWebhook, warnRegistries } from "./validate.js";
import { ActionRegistry } from "../actions/registry.js";
import { RegistryError } from "./load.js";

function registries(files: Record<string, string> = {}) {
  const home = tree({ "config.yaml": "configVersion: 1\n", "agents/a.yaml": "model: p/m\n", ...files });
  return loadRegistries(standardLayers(home, null, "/nonexistent"));
}

const pipeline = (steps: unknown[]) => PipelineSchema.parse({ id: "p", steps });

test("pipelines reject duplicate ids, unknown needs, cycles and unknown agents", () => {
  const r = registries();
  expect(validatePipeline(pipeline([{ id: "a", uses: "agent", with: { agent: "a" } }]), r)).toEqual([]);
  const dup = validatePipeline(
    pipeline([
      { id: "a", uses: "script" },
      { id: "a", uses: "script" },
    ]),
    r,
  );
  expect(dup.join()).toContain("duplicate step id");
  const needs = validatePipeline(pipeline([{ id: "a", uses: "script", needs: ["zzz"] }]), r);
  expect(needs.join()).toContain("zzz");
  const loop = validatePipeline(
    pipeline([
      { id: "a", uses: "script", needs: ["b"] },
      { id: "b", uses: "script", needs: ["a"] },
    ]),
    r,
  );
  expect(loop.join()).toContain("cycle");
  const agent = validatePipeline(pipeline([{ id: "a", uses: "agent", with: { agent: "ghost" } }]), r);
  expect(agent.join()).toContain('unknown agent "ghost"');
});

test("cron jobs check their schedule, call and delivery targets", () => {
  const r = registries({ "pipelines/p.yaml": "steps:\n  - { id: s, uses: script, with: { shell: ok } }\n" });
  const job = (extra: Record<string, unknown>) => cronJob("c", "event.emit", { event: "custom.x" }, extra);
  expect(validateCron(job({}), r)).toEqual([]);
  expect(validateCron(job({ schedule: "never o'clock" }), r).join()).toContain("cron c");
  expect(validateCron(job({ deliver: ["ghost"] }), r).join()).toContain('unknown deliver target "ghost"');
  const start = cronJob("c", "pipeline.start", { pipeline: "ghost" });
  expect(validateCron(start, r).join()).toContain("ghost");
  const wait = cronJob("c", "wait", {});
  expect(validateCron(wait, r).join()).toContain('"wait" is unavailable from then');
});

test("webhooks need a prompt and targets for delivery-only mode", () => {
  const r = registries();
  const hook = (extra: Record<string, unknown>) => webhookDef({ id: "h", ...extra });
  expect(validateWebhook(hook({}), r)).toEqual([]);
  expect(validateWebhook(hook({ verify: { provider: "x", secret: "S" } }), r)).toEqual([]);
  expect(validateWebhook(hook({ verify: { "hmac-sha256": { secret: "S", header: "x-sig" } }, parser: "scripts/p.py" }), r)).toEqual([]);
  expect(validateWebhook(hook({ deliverOnly: true, prompt: "x" }), r).join()).toContain("deliverOnly needs deliver targets");
  expect(validateWebhook(hook({ deliverOnly: true }), r).join()).toContain("deliverOnly needs a prompt");
});

test("pipelines reject an unavailable runtime before requesting structured output", () => {
  const home = tree({
    "config.yaml": "configVersion: 1\n",
    "agents/a.yaml": "model: p/m\n",
    "agents/b.yaml": "model: p/m\nruntime: plain\n",
    "pipelines/p.yaml": "steps:\n  - { id: s, uses: agent, with: { agent: b, outputs: { type: object } } }\n",
  });
  expect(() => loadRegistries(standardLayers(home, null, "/nonexistent"))).toThrow('unknown runtime "plain"');
});

test("agents cannot ask a runtime for capabilities it does not have", () => {
  const home = tree({
    "config.yaml": "configVersion: 1\n",
    "agents/a.yaml": "model: p/m\nruntime: unavailable\nmcps: [docs]\n",
    "mcps/docs.yaml": "command: docs-mcp\n",
  });
  expect(() => loadRegistries(standardLayers(home, null, "/nonexistent"))).toThrow('unknown runtime "unavailable"');
  const unknown = tree({ "config.yaml": "configVersion: 1\n", "agents/a.yaml": "model: p/m\nruntime: ghost\n" });
  expect(() => loadRegistries(standardLayers(unknown, null, "/nonexistent"))).toThrow('unknown runtime "ghost"');
});

test("whole registries validate and disabled channel targets only warn", () => {
  const home = tree({
    "config.yaml": "configVersion: 1\n",
    "agents/a.yaml": "model: p/m\n",
    "channels/off.yaml": "enabled: false\nsend: a.sh\n",
    "cron/j.yaml": "then: { uses: event.emit, with: { event: custom.x } }\ndeliver: [off]\n",
  });
  const r = loadRegistries(standardLayers(home, null, "/nonexistent"));
  expect(validateRegistries(r)).toEqual([]);
  expect(warnRegistries(r)).toEqual(['cron j: channel "off" is disabled, deliveries to it are skipped']);
});

test("the loader rejects unsupported directories without loading their entries", () => {
  for (const [removed, current] of [
    ["bots", "agents"],
    ["notifiers", "channels"],
  ]) {
    const home = tree({ [`${removed}/a.yaml`]: "model: p/m\n" });
    expect(() => loadRegistries(standardLayers(home, null, "/nonexistent"))).toThrow(`unsupported directory, use ${current}/`);
  }
});

test("the production loader rejects static option errors beside templates with file positions", () => {
  const home = tree({
    "config.yaml": "configVersion: 1\n",
    "agents/a.yaml": "model: p/m\n",
    "pipelines/p.yaml":
      'steps:\n  - id: s\n    uses: agent\n    with:\n      agent: a\n      prompt: "{{ quest.prompt }}"\n      typo: true\n',
  });
  let caught: unknown;
  try {
    loadRegistries(standardLayers(home, null, "/nonexistent"), {}, new ActionRegistry().sets());
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(RegistryError);
  if (!(caught instanceof RegistryError)) return;
  expect(caught.message).toContain("p.yaml:7:7");
  expect(caught.diagnostics).toMatchObject([{ path: "steps.s.with.typo", line: 7, col: 7 }]);
});

test("warnRegistries reports risky permissions.shell patterns for enabled agents", () => {
  const r = registries({
    "agents/b.yaml": 'model: p/m\npermissions: { shell: ["*", "git diff; rm x"] }\n',
    "agents/c.yaml": 'model: p/m\nenabled: false\npermissions: { shell: ["*"] }\n',
  });
  const warnings = warnRegistries(r);
  expect(warnings).toHaveLength(2);
  expect(warnings.join()).toContain("agent b");
});

test("warnRegistries reports one deprecation per enabled tool and keeps it loadable", () => {
  const r = registries({
    "tools/lint.yaml": "command: bun\nargs: [run, lint]\n",
    "tools/off.yaml": "command: bun\nenabled: false\n",
    "agents/b.yaml": "model: p/m\nruntimeOptions: { opencode: { tools: { lint: true } } }\n",
    "agents/c.yaml": "model: p/m\nruntimeOptions: { opencode: { tools: { lint: true } } }\n",
  });
  expect(warnRegistries(r)).toEqual(['tool lint is deprecated; use agent permissions.shell: ["bun run lint *"]']);
  expect(validateRegistries(r)).toEqual([]);
});
