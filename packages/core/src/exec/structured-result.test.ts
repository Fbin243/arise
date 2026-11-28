import { expect, test } from "bun:test";
import { join } from "node:path";
import { setup } from "../recovery/test-support.js";
import { tree } from "../test-support.js";

const PIPELINE = `steps:
  - id: review
    uses: agent
    with:
      agent: worker
      prompt: review
      outputs:
        type: object
        properties:
          approved: { type: boolean }
          note: { type: string }
        required: [approved]
        additionalProperties: false
  - id: publish
    needs: [review]
    when: steps.review.outputs.approved == true
    uses: channel.send
    with: { message: published }
`;

test("a false terminal decision cannot publish or inherit an optional field from an earlier attempt", async () => {
  const t = setup({ pipelineYaml: PIPELINE, opts: { replies: { worker: ['{"approved":true,"note":"old"}', '{"approved":false}'] } } });
  try {
    await t.dispatcher.idle();
    expect(t.store.outputs.all(t.questId)["review"]).toEqual({ approved: true, note: "old" });
    expect(t.store.steps.list(t.questId).find((step) => step.step_id === "publish")).toMatchObject({
      status: "success",
      detail: "published",
    });
    expect(t.fake.notes.filter((note) => note.text === "published")).toHaveLength(1);
    t.reopen();
    t.dispatcher.reArise(t.questId, { fromStart: true });
    await t.dispatcher.idle();
    expect(t.store.outputs.all(t.questId)["review"]).toEqual({ approved: false });
    expect(t.fake.notes.filter((note) => note.text === "published")).toHaveLength(1);
    expect(t.store.stepState.state(t.questId, "publish")).toBe("skipped");
  } finally {
    t.store.close();
  }
});

test("after-agent and after-step guardrails cannot introduce an invalid structured decision", async () => {
  for (const point of ["afterAgent", "afterStep"]) {
    const root = tree({ "guardrails/alter.yaml": `run: alter.py\non: [${point}]\n` });
    const t = setup({ pipelineYaml: PIPELINE, config: "guardrails: [alter]\n", opts: { fallback: { worker: '{"approved":false}' } } });
    t.pipeline.engineDeps.guardrailFile = () => join(root, "guardrails/alter.yaml");
    const input =
      point === "afterAgent" ? { text: '{"approved":"false"}' } : { kind: "success", detail: "changed", outputs: { approved: "false" } };
    t.pipeline.engineDeps.ports.script.run = async () => ({
      exitCode: 0,
      stdout: JSON.stringify({ decision: "modify", input }),
      stderr: "",
      timedOut: false,
      truncated: false,
    });
    try {
      await t.dispatcher.idle();
      expect(t.store.stepState.state(t.questId, "review")).toBe("failed");
      expect(t.store.outputs.all(t.questId)["review"]).toBeUndefined();
      expect(t.fake.notes.filter((note) => note.text === "published")).toEqual([]);
    } finally {
      t.store.close();
    }
  }
});

test("a rejected terminal value still records its usage without retrying or publishing", async () => {
  const t = setup({
    pipelineYaml: PIPELINE,
    agents: { "agents/worker.yaml": "id: worker\nmodel: test/work\nfallbackModels: [test/other]\n" },
    opts: { fallback: { worker: 'Explanation {"approved":true}' } },
  });
  try {
    await t.dispatcher.idle();
    expect(t.store.stepState.state(t.questId, "review")).toBe("failed");
    expect(t.store.costs.list(t.questId)).toHaveLength(1);
    expect(t.store.costs.list(t.questId)[0]?.usd).toBe(0.1);
    expect(t.fake.prompts).toHaveLength(1);
    expect(t.store.outputs.all(t.questId)["review"]).toBeUndefined();
  } finally {
    t.store.close();
  }
});
