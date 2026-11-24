import { describe, expect, it } from "bun:test";
import { scanQuests } from "./scan.js";
import { setup } from "./test-support.js";

const MIN = 60_000;

function scan(t: ReturnType<typeof setup>, now: number, dry = false) {
  return scanQuests({ store: t.store, config: t.pipeline.engineDeps.config, pipeline: t.pipeline, now, dry });
}

describe("quest scan", () => {
  it("reminds about a blocked quest once per interval", async () => {
    const t = setup({
      pipelineYaml: "steps:\n  - id: job\n    uses: script\n    with:\n      shell: x\n",
      opts: { shellResults: [false] },
      config: "recovery:\n  remindMin: 30\n",
    });
    await t.dispatcher.idle();
    expect(t.store.quests.must(t.questId).needs_human).toBe(1);
    const at = Date.now();
    expect(scan(t, at + 10 * MIN).findings).toEqual([]);
    const first = scan(t, at + 31 * MIN).findings;
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ kind: "blocked", questId: t.questId });
    expect(first[0]?.detail).toContain("job fail");
    expect(scan(t, at + 40 * MIN).findings).toEqual([]);
    expect(scan(t, at + 62 * MIN).findings).toHaveLength(1);
  });

  it("dry scans do not consume reminders", async () => {
    const t = setup({
      pipelineYaml: "steps:\n  - id: job\n    uses: script\n    with:\n      shell: x\n",
      opts: { shellResults: [false] },
    });
    await t.dispatcher.idle();
    const at = Date.now() + 120 * MIN;
    expect(scan(t, at, true).findings).toHaveLength(1);
    expect(scan(t, at, true).findings).toHaveLength(1);
    expect(scan(t, at).findings).toHaveLength(1);
    expect(scan(t, at).findings).toEqual([]);
  });

  it("flags a step that shows running with nothing executing it, once", async () => {
    const t = setup({ pipelineYaml: "steps:\n  - id: job\n    uses: channel.send\n    with:\n      message: hi\n" });
    await t.dispatcher.idle();
    t.store.quests.patch(t.questId, { completed: 0 });
    t.store.steps.set(t.questId, "job", "running");
    const at = Date.now();
    expect(scan(t, at + MIN).findings).toEqual([]);
    const found = scan(t, at + 5 * MIN).findings;
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ kind: "stuck", stepId: "job" });
    expect(scan(t, at + 6 * MIN).findings).toEqual([]);
  });

  it("reminds about an approval that has waited past remindMin", async () => {
    const t = setup({ pipelineYaml: "steps:\n  - id: gate\n    uses: approval\n    with: {}\n    remind: 10m\n" });
    await t.dispatcher.idle();
    const at = Date.now();
    expect(scan(t, at + 5 * MIN).findings).toEqual([]);
    expect(scan(t, at + 11 * MIN).findings[0]).toMatchObject({ kind: "approval", stepId: "gate" });
  });

  it("asks to advance a wait that passed maxWaitMin", async () => {
    const t = setup({
      pipelineYaml:
        "steps:\n  - id: w\n    uses: wait\n    with:\n      triggers:\n        - when: custom.never\n          then:\n            uses: wait.resolve\n            with:\n              outcome: success\n    maxWait: 5m\n",
    });
    await t.dispatcher.idle();
    const at = Date.now();
    expect(scan(t, at + 2 * MIN).advance).toEqual([]);
    expect(scan(t, at + 6 * MIN).advance).toEqual([t.questId]);
  });

  it("reports a quota pause that nobody has resumed", async () => {
    const t = setup({
      pipelineYaml: "steps:\n  - id: job\n    uses: agent\n    with:\n      prompt: x\n      agent: worker\n",
      config: "recovery:\n  quotaCooldownMin: 0\n  remindMin: 30\n",
    });
    t.runtime.runAgent = () => Promise.reject(new Error("insufficient_quota"));
    await t.dispatcher.idle();
    expect(t.dispatcher.tick(Date.now() + 1000 * MIN)).toEqual([]);
    const found = scan(t, Date.now() + 40 * MIN).findings;
    expect(found[0]).toMatchObject({ kind: "paused" });
  });
});
