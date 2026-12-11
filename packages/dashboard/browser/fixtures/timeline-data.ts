import type { QuestStep, TimelineTransition } from "../../src/api";
import { transcriptTurns } from "../../src/transcript";

const step = (id: string, agent: string): QuestStep => ({
  id, kind: "agent", bot: agent, sessionIds: [agent], stage: id, needs: [], on: {},
  status: "success", attempts: 1, detail: null, outputFile: null, input: null, outputs: null,
  updatedAt: null, enteredAt: null, loops: { fail: 0, revise: 0, timeout: 0 },
  retries: 0, resumes: 0, timeoutMin: null, maxWaitMin: null,
});
const transition = (id: number, stepId: string, at: number, to: TimelineTransition["to"]): TimelineTransition => ({
  id, stepId, at, to, from: "ready", event: "start", sinceStart: 0,
});

export const timelineData = {
  steps: [step("draft", "builder"), step("review", "reviewer")],
  transitions: [
    transition(1, "draft", 1000, "running"),
    transition(2, "draft", 20_000, "succeeded"),
    transition(3, "review", 21_000, "running"),
  ],
};

export const timelineTurns = transcriptTurns(["builder", "reviewer"].map((agent, index) => ({
  sessionId: agent, agent, title: agent, created: index === 0 ? 1000 : 21_000, cost: 0,
  entries: Array.from({ length: index === 0 ? 10_000 : 40 }, (_, line) => ({
    kind: "text" as const, ts: (index === 0 ? 1001 : 21_001) + line,
    text: `${agent} line ${line}`, truncated: false,
  })),
})));
