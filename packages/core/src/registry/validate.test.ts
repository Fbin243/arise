import { expect, test } from "bun:test";
import { tree } from "../test-support.js";
import { standardLayers } from "./load.js";
import { cronJob } from "../__tests__/automation.js";
import { WebhookSchema } from "./automation-schemas.js";
import { PipelineSchema } from "./schemas.js";
import { loadRegistries, validateCron, validatePipeline, validateRegistries, validateWebhook, warnRegistries } from "./validate.js";

function registries(files: Record<string, string> = {}) {
  const home = tree({ "agents/a.yaml": "model: p/m\n", ...files });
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

test("webhooks need a secret for signatures and a prompt for delivery-only mode", () => {
  const r = registries();
  const hook = (extra: Record<string, unknown>) => WebhookSchema.parse({ id: "h", ...extra });
  expect(validateWebhook(hook({}), r)).toEqual([]);
  expect(validateWebhook(hook({ signature: "github" }), r).join()).toContain("needs secret");
  expect(validateWebhook(hook({ signature: "github", secret: "S", verify: { provider: "x" } }), r).join()).toContain(
    "either signature or verify",
  );
  expect(validateWebhook(hook({ deliverOnly: true }), r).join()).toContain("deliverOnly needs a prompt");
});

test("pipelines reject structured output when the runtime cannot produce it", () => {
  const home = tree({
    "agents/a.yaml": "model: p/m\n",
    "runtimes/plain.yaml": "command: plain\ncapabilities: { structuredOutput: false, conversation: true }\n",
    "agents/b.yaml": "model: p/m\nruntime: plain\n",
    "pipelines/p.yaml": "steps:\n  - { id: s, uses: agent, with: { agent: b, outputs: { type: object } } }\n",
  });
  expect(() => loadRegistries(standardLayers(home, null, "/nonexistent"))).toThrow("structuredOutput");
});

test("agents cannot ask a runtime for capabilities it does not have", () => {
  const home = tree({
    "agents/a.yaml": "model: p/m\nruntime: llm\nmcps: [docs]\n",
    "mcps/docs.yaml": "command: docs-mcp\n",
  });
  expect(() => loadRegistries(standardLayers(home, null, "/nonexistent"))).toThrow("does not support mcp");
  const unknown = tree({ "agents/a.yaml": "model: p/m\nruntime: ghost\n" });
  expect(() => loadRegistries(standardLayers(unknown, null, "/nonexistent"))).toThrow('unknown runtime "ghost"');
});

test("whole registries validate and disabled notifier targets only warn", () => {
  const home = tree({
    "agents/a.yaml": "model: p/m\n",
    "notifiers/off.yaml": "run: a.sh\nenabled: false\n",
    "cron/j.yaml": "then: { uses: event.emit, with: { event: custom.x } }\ndeliver: [off]\n",
  });
  const r = loadRegistries(standardLayers(home, null, "/nonexistent"));
  expect(validateRegistries(r)).toEqual([]);
  expect(warnRegistries(r)).toEqual(['cron j: notifier "off" is disabled, deliveries to it are skipped']);
});
