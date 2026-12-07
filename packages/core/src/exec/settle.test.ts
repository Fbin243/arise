import { describe, expect, it } from "bun:test";
import { outcome } from "@arise/sdk";
import { parsePause } from "../recovery/policy.js";
import { setup } from "../recovery/test-support.js";
import type { StepResult } from "../fsm/types.js";
import { captureTelemetry } from "../telemetry/test-support.js";
import { type Inputs, settle } from "./settle.js";
import { readFileSync } from "node:fs";

const CONFIG = "recovery:\n  retry: { max: 2, backoffSec: [1, 2] }\n  quotaCooldownMin: 5\n  maxQuotaPauses: 1\n";
const PIPELINE = [
  "steps:",
  "  - id: build",
  "    emit: built",
  "    uses: script",
  "    with:",
  "      shell: build",
  "  - id: check",
  "    needs:",
  "      - build",
  "    uses: script",
  "    with:",
  "      shell: check",
  "    on:",
  "      fail:",
  "        goto: build",
  '        prompt: "fix: {{detail}}"',
  "        checkpoint: amend",
  "        maxLoops: 1",
  "        exhausted: out of loops",
  "  - id: ship",
  "    needs:",
  "      - check",
  "    uses: script",
  "    with:",
  "      shell: ship",
].join("\n");

async function rig(pipelineYaml = PIPELINE) {
  const cap = captureTelemetry();
  const t = setup({ pipelineYaml, config: CONFIG });
  await t.dispatcher.idle();
  const deps = t.pipeline.engineDeps;
  const dropped: string[] = [];
  const patched = {
    ...deps,
    telemetry: cap.telemetry,
    watches: { ensure: () => undefined, drop: (_q: string, stepId: string) => void dropped.push(stepId) },
  };
  const def = t.pipeline.definition(t.questId);
  const step = (id: string) => {
    const found = def.steps.find((s) => s.id === id);
    if (found === undefined) throw new Error(`no step ${id}`);
    return found;
  };
  const run = (id: string, out: StepResult, inputs: Inputs = new Map(), entering = true) => {
    t.seed(id, entering ? "running" : "waiting");
    return settle({ d: patched, questId: t.questId, def, step: step(id), inputs }, out);
  };
  return { t, dropped, run, cap };
}

it("preserves complete detail and captures file references before resets for fail and revise routes", async () => {
  for (const kind of ["fail", "revise"] as const) {
    for (const conditional of [false, true]) {
      const yaml = PIPELINE.replace("      fail:", `      ${kind}:${conditional ? '\n        when: "facts.reroute == true"' : ""}`).replace(
        'prompt: "fix: {{detail}}"',
        'prompt: "fix: {{detail}} file: {{steps.check.outputs.file}}"',
      );
      const { t, run } = await rig(yaml);
      t.store.facts.set(t.questId, "reroute", true);
      const inputs: Inputs = new Map();
      const text = `${"x".repeat(11000)}COMPLETE-TAIL`;
      expect(await run("check", outcome(conditional ? "success" : kind, text), inputs)).toBe(true);
      const prompt = inputs.get("build")?.prompt ?? "";
      expect(prompt).toStartWith(`fix: ${text} file: `);
      const file = prompt.slice(`fix: ${text} file: `.length);
      expect(readFileSync(file, "utf8")).toBe(text);
      expect(t.store.steps.list(t.questId).find((s) => s.step_id === "check")?.output_file).toBeNull();
    }
  }
});

it("persists a bounded summary with recoverable tail without changing stored action outputs", async () => {
  const { t, run } = await rig();
  const text = `${"x".repeat(11000)}TAIL`;
  t.store.outputs.snapshot(t.questId, "build", 1, { validated: text, file: "user-value" });
  expect(await run("build", outcome("success", text))).toBe(true);
  const row = t.store.steps.list(t.questId).find((s) => s.step_id === "build");
  expect(row?.detail?.length).toBeLessThanOrEqual(4000);
  expect(row?.detail).toEndWith(`... (truncated, ${String(text.length)} chars)`);
  expect(readFileSync(row?.output_file ?? "", "utf8")).toBe(text);
  expect(t.store.outputs.all(t.questId)["build"]).toEqual({ validated: text, file: "user-value" });
});

it("retains bounded failure and revision evidence even when a route resets the step projection", async () => {
  for (const kind of ["fail", "revise"] as const) {
    const { t, run } = await rig();
    const detail = "x".repeat(5000);
    await run("check", outcome(kind, detail));
    const evidence = t.store.questEvents.list(t.questId).find((e) => e.kind === `step.${kind}`);
    expect(JSON.parse(evidence?.detail ?? "{}")).toEqual({ step: "check", detail: detail.slice(0, 4000) });
  }
});

it("passes agent-sized detail above the former 2000-character cut intact to routing prompts", async () => {
  for (const size of [2001, 3000, 4000]) {
    const { t, run } = await rig();
    const inputs: Inputs = new Map();
    const text = `${"x".repeat(size - 4)}TAIL`;
    expect(await run("check", outcome("fail", text), inputs)).toBe(true);
    expect(inputs.get("build")?.prompt).toBe(`fix: ${text}`);
    expect(t.store.steps.list(t.questId).find((s) => s.step_id === "check")?.output_file).toBeNull();
  }
});

describe("settle", () => {
  it("marks success, clears counters and emits the step event", async () => {
    const { t, run } = await rig();
    t.store.stepState.setCounter(t.questId, "build", "retry", 2);
    expect(await run("build", outcome("success", "built it"))).toBe(true);
    expect(t.status()["build"]).toBe("success");
    expect(t.store.stepState.counter(t.questId, "build", "retry")).toBe(0);
    expect(t.store.questEvents.list(t.questId).some((e) => e.kind === "built" && e.detail === "built it")).toBe(true);
  });

  it("parks wait and halt outcomes without continuing", async () => {
    const { t, run } = await rig();
    t.store.stepState.setCounter(t.questId, "build", "retry", 2);
    expect(await run("build", outcome("wait", "waiting"))).toBe(false);
    expect(t.status()["build"]).toBe("wait");
    expect(t.store.stepState.counter(t.questId, "build", "retry")).toBe(0);
    expect(await run("check", outcome("halt", "stopped"))).toBe(false);
    expect(t.status()["check"]).toBe("halted");
  });

  it("schedules a retry with a backoff pause while entering", async () => {
    const { t, run } = await rig();
    expect(await run("build", outcome("retry", "ECONNRESET"))).toBe(false);
    expect(t.status()["build"]).toBe("pending");
    expect(t.store.stepState.counter(t.questId, "build", "retry")).toBe(1);
    const pause = parsePause(t.store.stepState.pause(t.questId));
    expect(pause?.reason).toBe("retry");
    expect(pause?.step).toBe("build");
    expect(t.kinds()).toContain("retry");
  });

  it("counts retries and quota pauses by StepError kind", async () => {
    const { t, run, cap } = await rig();
    await run("build", outcome("retry", "ECONNRESET"));
    await run("check", outcome("pause", "insufficient_quota"));
    const kinds = cap.telemetry.metrics.snapshot().find((f) => f.name === "arise_step_retries_total")?.samples;
    expect(kinds?.map((s) => `${s.labels["error_kind"] ?? ""}=${String(s.value)}`).sort()).toEqual(["quota=1", "transient=1"]);
    expect(cap.lines.find((l) => l.message === "step will be retried")?.bindings).toMatchObject({
      step_id: "build",
      quest_id: t.questId,
      labels: { repo: "repo" },
    });
  });

  it("keeps a waiting step waiting when a retry happens mid wait", async () => {
    const { t, run } = await rig();
    expect(await run("build", outcome("retry", "ECONNRESET"), new Map(), false)).toBe(false);
    expect(t.status()["build"]).toBe("wait");
    expect(t.store.stepState.pause(t.questId)).toBeUndefined();
  });

  it("gives up and blocks once the retry budget is spent", async () => {
    const { t, run } = await rig();
    t.store.stepState.setCounter(t.questId, "build", "retry", 2);
    expect(await run("build", outcome("retry", "ECONNRESET"))).toBe(false);
    expect(t.status()["build"]).toBe("fail");
    expect(t.store.quests.must(t.questId).needs_human_reason).toContain("gave up after 2 retries");
  });

  it("pauses on quota and notifies, then blocks when pauses run out", async () => {
    const { t, run } = await rig();
    expect(await run("build", outcome("pause", "insufficient_quota"))).toBe(false);
    expect(t.status()["build"]).toBe("pending");
    const pause = parsePause(t.store.stepState.pause(t.questId));
    expect(pause?.reason).toBe("quota");
    expect(pause?.until).not.toBeNull();
    expect(t.fake.notes.some((n) => n.text.includes("Quest paused (quota)"))).toBe(true);
    expect(await run("build", outcome("pause", "insufficient_quota"))).toBe(false);
    expect(t.status()["build"]).toBe("fail");
    expect(t.store.quests.must(t.questId).needs_human_reason).toContain("quota or credit error persists after 1 pauses");
  });

  it("blocks a failure that has no rule", async () => {
    const { t, run } = await rig();
    expect(await run("build", outcome("fail", "boom"))).toBe(false);
    expect(t.status()["build"]).toBe("fail");
    expect(t.store.quests.must(t.questId).needs_human_reason).toBe("build fail: boom");
  });

  it("follows an on rule: reset dependents, queue the rendered prompt and checkpoint", async () => {
    const { t, run } = await rig();
    const inputs: Inputs = new Map();
    expect(await run("check", outcome("fail", "lint failed"), inputs)).toBe(true);
    expect(t.status()).toEqual({ build: "pending", check: "pending", ship: "pending" });
    expect(inputs.get("build")).toEqual({ prompt: "fix: lint failed", checkpoint: "amend" });
    expect(t.store.stepState.loopCount(t.questId, "check", "fail")).toBe(1);
  });

  it("preserves a cancelled sibling when stopped during a failure route", async () => {
    const { t, run } = await rig(PIPELINE.replace("      - check", "      - build"));
    t.reopen();
    t.seed("ship", "running");
    const inputs: Inputs = new Map();
    const routed = run("check", outcome("fail", "lint failed"), inputs);
    await Promise.resolve();
    expect(t.store.stepState.loopCount(t.questId, "check", "fail")).toBe(1);
    t.life.terminate(t.questId, "stopped by human");
    expect(t.life.machine.state(t.questId, "ship")).toBe("cancelled");
    const continued = await routed;
    expect(t.life.machine.state(t.questId, "ship")).toBe("cancelled");
    expect(t.status()["ship"]).toBe("halted");
    expect(inputs.size).toBe(0);
    expect(continued).toBe(false);
  });

  it("stops following the rule when its loop budget is exhausted", async () => {
    const { t, run } = await rig();
    const inputs: Inputs = new Map();
    await run("check", outcome("fail", "one"), inputs);
    expect(await run("check", outcome("fail", "two"), inputs)).toBe(false);
    expect(t.store.quests.must(t.questId).needs_human_reason).toBe("out of loops");
  });

  it("records a timeout and drops its poll", async () => {
    const { t, run, dropped } = await rig();
    expect(await run("build", outcome("timeout", "too slow"))).toBe(false);
    expect(dropped).toEqual(["build"]);
    expect(t.status()["build"]).toBe("timeout");
    expect(t.kinds()).toContain("timeout");
    expect(t.store.quests.must(t.questId).needs_human_reason).toBe("build timed out: too slow");
  });

  it("leaves a step pending when the timeout came from a manual pause", async () => {
    const { t, run, dropped } = await rig();
    t.store.stepState.setPause(t.questId, { reason: "manual", step: "build", detail: "hold", until: null, at: 1 });
    expect(await run("build", outcome("timeout", "interrupted"))).toBe(false);
    expect(dropped).toEqual(["build"]);
    expect(t.status()["build"]).toBe("pending");
    expect(t.store.quests.must(t.questId).needs_human).toBe(0);
  });
});
