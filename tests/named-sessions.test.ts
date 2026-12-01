import { expect, test } from "bun:test";
import type { AgentRunArgs } from "@arise/sdk/ports";
import { makeRig, WORKER_BOT } from "./behavior/support.js";

const pipeline = `id: named
steps:
  - id: draft
    uses: agent
    with: { agent: worker, session: draft, prompt: draft-base }
  - id: review
    needs: [draft]
    uses: agent
    with: { agent: worker, session: review, prompt: review-base }
  - id: check
    needs: [review]
    uses: script
    with: { shell: check }
    on:
      fail: { goto: draft, prompt: repair, maxLoops: 2, exhausted: failed }
  - id: hold
    needs: [check]
    uses: wait
    with:
      triggers:
        - { when: custom.release, then: { uses: wait.resolve, with: { outcome: success } } }
`;

function rigWithSessions() {
  const rig = makeRig({
    tree: { "agents/worker.yaml": WORKER_BOT, "pipelines/named.yaml": pipeline },
    shellResults: [false, true],
  });
  const requests: AgentRunArgs[] = [];
  let fail = false;
  rig.fake.agent.runAgent = async (request) => {
    requests.push(request);
    const sessionId = request.sessionId ?? `conversation-${requests.length}`;
    request.onSession?.(sessionId);
    if (fail) {
      fail = false;
      throw new Error("fixture failure after allocation");
    }
    return { sessionId, text: "done", tokens: 1, costUsd: 0 };
  };
  return {
    ...rig,
    requests,
    failNext: () => {
      fail = true;
    },
  };
}

test("write sessions isolate names and quests and retain conversations through loops, guidance and restart", async () => {
  const rig = rigWithSessions();
  try {
    const id = await rig.engine.commands.start(rig.rt.id, "work", { pipeline: "named" });
    await rig.settle();
    expect(rig.requests.map((request) => request.sessionId)).toEqual([undefined, undefined, "conversation-1", "conversation-2"]);
    expect(rig.requests[2]?.prompt).toBe("repair");
    expect(rig.engine.store.quests.must(id).session_id).toBeNull();
    expect(rig.engine.store.stepState.sessions(id)).toEqual([
      { name: "draft", sessionId: "conversation-1", agent: "worker", step: "draft" },
      { name: "review", sessionId: "conversation-2", agent: "worker", step: "review" },
    ]);
    rig.engine.commands.controls(id).gotoStep(id, "review", "specific guidance");
    await rig.settle();
    expect(rig.requests.at(-1)?.sessionId).toBe("conversation-2");
    expect(rig.requests.at(-1)?.prompt).toContain("specific guidance");
    expect(rig.requests.at(-1)?.prompt.includes("review-base")).toBe(false);
    const other = await rig.engine.commands.start(rig.rt.id, "other work", { pipeline: "named" });
    await rig.settle();
    expect(rig.engine.store.stepState.session(other, "draft")).not.toBe("conversation-1");
    rig.engine.commands.restart(id, { fromStart: true });
    await rig.settle();
    expect(rig.requests.slice(-2).map((request) => request.sessionId)).toEqual(["conversation-1", "conversation-2"]);
  } finally {
    rig.engine.close();
  }
});

test("retrying a failed named run reuses the conversation allocated before failure", async () => {
  const rig = rigWithSessions();
  rig.failNext();
  try {
    const id = await rig.engine.commands.start(rig.rt.id, "work", { pipeline: "named" });
    await rig.settle();
    expect(rig.engine.store.stepState.session(id, "draft")).toBe("conversation-1");
    rig.engine.commands.controls(id).retryStep(id, "draft");
    await rig.settle();
    expect(rig.requests[1]?.sessionId).toBe("conversation-1");
  } finally {
    rig.engine.close();
  }
});
