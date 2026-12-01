import { describe, expect, it } from "bun:test";
import { FULL_RUNTIME_CAPS, type AgentRuntime } from "@arise/sdk/ports";
import { setup } from "../recovery/test-support.js";

function recording(seen: { agent: string; session: string | undefined }[]): AgentRuntime {
  let n = 0;
  return {
    id: "opencode",
    capabilities: FULL_RUNTIME_CAPS,
    async *start(req) {
      seen.push({ agent: req.agent, session: req.sessionId });
      n += 1;
      const sessionId = req.sessionId ?? `${req.agent}-${n}`;
      req.onSession?.(sessionId);
      yield { type: "result", runId: req.runId, sessionId, text: "ok", status: "completed" };
      yield { type: "done", runId: req.runId };
    },
    abort: () => Promise.resolve(),
  };
}

const step = (id: string, agent: string, extra = "", needs = "") =>
  `  - id: ${id}\n${needs === "" ? "" : `    needs: [${needs}]\n`}    uses: agent\n    with:\n      agent: ${agent}\n      prompt: go${extra}\n`;

function rerun(t: ReturnType<typeof setup>, runtime: AgentRuntime): void {
  t.fake.runtimeRegistry.register(runtime);
  t.store.stepState.clearSessions(t.questId);
  t.store.quests.patch(t.questId, { completed: 0, session_id: null });
  t.dispatcher.reArise(t.questId, { fromStart: true });
}

describe("agent sessions in a pipeline", () => {
  it("reuses one session per agent, and starts fresh or named sessions on request", async () => {
    const yaml = [
      "steps:\n",
      step("a", "scout"),
      step("b", "scout", "", "a"),
      step("c", "scout", "\n      session: new", "b"),
      step("d", "judge", "\n      session: chat", "c"),
      step("e", "scout", "\n      session: chat", "d"),
    ].join("");
    const t = setup({ pipelineYaml: yaml });
    await t.dispatcher.idle();
    const seen: { agent: string; session: string | undefined }[] = [];
    rerun(t, recording(seen));
    await t.dispatcher.idle();
    expect(seen.map((s) => s.session)).toEqual([undefined, "scout-1", undefined, undefined, "judge-4"]);
    expect(t.store.stepState.session(t.questId, "agent:scout")).toBe("scout-1");
  });

  it("keeps the session of an interrupted agent so a resume continues it", async () => {
    const t = setup({ pipelineYaml: `steps:\n${step("build", "worker")}    timeout: 30ms\n` });
    const hung: AgentRuntime = {
      id: "opencode",
      capabilities: FULL_RUNTIME_CAPS,
      async *start(req) {
        req.onSession?.("w-1");
        await new Promise(() => undefined);
        yield { type: "done", runId: req.runId };
      },
      abort: () => Promise.resolve(),
    };
    await t.dispatcher.idle();
    rerun(t, hung);
    await t.dispatcher.idle();
    expect(t.status()["build"]).toBe("timeout");
    expect(t.store.quests.must(t.questId).session_id).toBe("w-1");
  });
});
