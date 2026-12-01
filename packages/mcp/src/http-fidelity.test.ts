import { describe, expect, it } from "bun:test";
import { setup } from "./test-fixture.js";
import type { ApprovalRequest } from "./tools.js";

const request = {
  text: "task",
  source: "custom",
  pipeline: "p",
  repo: "r",
  channel: "ch",
  actor: "a",
  labels: { l: "v" },
  headers: { h: "v" },
  query: { q: "v" },
  facts: { nested: [1, true] },
  body: ["x"],
  mode: "autonomous",
  key: "stable",
};

const writes = [
  ["arise_request_submit", request, "/requests", request],
  ["arise_route_test", request, "/routes/test", request],
  [
    "arise_start_quest",
    { prompt: "task", repo: "r", planMode: "grill" },
    "/requests",
    { text: "task", source: "mcp", repo: "r", facts: { "plan.mode": "grill" } },
  ],
  [
    "arise_agent_ask",
    { quest: "q", agent: "a", message: "help", key: "k" },
    "/agents/ask",
    { quest: "q", agent: "a", message: "help", key: "k" },
  ],
  [
    "arise_quest_signal",
    { id: "q", signal: { kind: "decide", choice: "answer", note: "yes", quest: "q" } },
    "/quests/q/signal",
    { kind: "decide", choice: "answer", note: "yes", quest: "q" },
  ],
  ["arise_quest_message", { id: "q", text: "guide" }, "/quests/q/message", { text: "guide" }],
  ["arise_quest_decide", { id: "q", choice: "answer", note: "yes" }, "/quests/q/decide", { choice: "answer", note: "yes" }],
  ["arise_quest_pause", { id: "q", reason: "wait" }, "/quests/q/pause", { reason: "wait" }],
  ["arise_quest_interrupt", { id: "q", reason: "wait" }, "/quests/q/interrupt", { reason: "wait" }],
  ["arise_quest_unpause", { id: "q" }, "/quests/q/unpause", undefined],
  ["arise_quest_restart", { id: "q", fromStart: true }, "/quests/q/restart", { fromStart: true }],
  ["arise_step_retry", { id: "q", step: "s" }, "/quests/q/steps/s/retry", undefined],
  ["arise_step_skip", { id: "q", step: "s", reason: "skip" }, "/quests/q/steps/s/skip", { reason: "skip" }],
  ["arise_step_goto", { id: "q", step: "s", text: "guide" }, "/quests/q/steps/s/goto", { text: "guide" }],
  [
    "arise_runtime_form_reply",
    { id: "q", session: "s", form: "f", answer: { selected: ["a"] } },
    "/quests/q/sessions/s/forms/f/reply",
    { answer: { selected: ["a"] } },
  ],
  ["arise_worktree_use", { id: "q", target: "branch", confirm: true }, "/quests/q/worktree", { target: "branch", confirm: true }],
  [
    "arise_guardrail_test",
    { id: "g", repo: "r", point: "before", input: { x: 1 }, labels: { l: "v" } },
    "/guardrails/g/test",
    { point: "before", input: { x: 1 }, labels: { l: "v" } },
  ],
  [
    "arise_watch_add",
    { watcher: "poll", params: { x: [1] }, origin: "agent", ttlMin: 4, every: "1m", session: "s", deliver: ["c"] },
    "/watches",
    { watcher: "poll", params: { x: [1] }, origin: "agent", ttlMin: 4, every: "1m", session: "s", deliver: ["c"] },
  ],
  ["arise_watch_resume", { id: "w", ttlMin: 60 }, "/watches/w/resume", { ttlMin: 60 }],
  ["arise_watch_run", { id: "w" }, "/watches/w/run", undefined],
  ["arise_watch_reset", { id: "w" }, "/watches/w/reset", undefined],
  [
    "arise_webhook_test",
    { id: "h", payload: { x: 1 }, headers: { h: "v" } },
    "/webhooks/h/test",
    { payload: { x: 1 }, headers: { h: "v" } },
  ],
] as const;

describe("MCP typed HTTP bodies", () => {
  it.each(writes)("%s preserves the full native body", async (name, args, path, body) => {
    const { client, calls } = await setup({ options: { approve: async () => true } });
    try {
      const result = await client.callTool({ name, arguments: args });
      expect(result.isError).not.toBe(true);
      expect(calls.at(-1)?.method).toBe("POST");
      expect(calls.at(-1)?.url.pathname).toBe(`/api${path}`);
      expect(calls.at(-1)?.body).toEqual(body);
    } finally {
      await client.close();
    }
  });

  it.each([
    ["arise_approve", {}, "decide", { choice: "approve" }],
    ["arise_decide", { choice: "answer", note: "yes" }, "decide", { choice: "answer", note: "yes" }],
    ["arise_answer", { text: "yes" }, "decide", { choice: "answer", note: "yes" }],
    ["arise_feedback", { text: "revise" }, "message", { text: "revise" }],
    ["arise_steer", { text: "guide" }, "message", { text: "guide" }],
    ["arise_message", { text: "guide" }, "message", { text: "guide" }],
    ["arise_reject", {}, "stop", { reason: "rejected by human" }],
    ["arise_stop", {}, "stop", {}],
    ["arise_retry", {}, "restart", {}],
    ["arise_restart", { fromStart: true }, "restart", { fromStart: true }],
  ] as const)("%s retains compatibility semantics and approval sees full IDs", async (name, extra, path, body) => {
    const approvals: ApprovalRequest[] = [];
    const { client, calls } = await setup({
      options: {
        approve: (approval) => {
          approvals.push(approval);
          return Promise.resolve(true);
        },
      },
    });
    try {
      expect((await client.callTool({ name, arguments: { id: "1234", ...extra } })).isError).not.toBe(true);
      expect(calls.at(-1)?.url.pathname).toBe(`/api/quests/12345678-full%2Fquest/${path}`);
      expect(calls.at(-1)?.body).toEqual(body);
      if (path !== "stop") expect(approvals[0]?.input["id"]).toBe("12345678-full/quest");
    } finally {
      await client.close();
    }
  });

  it("approval cannot mutate the accepted body and denial never reaches HTTP", async () => {
    const { client, calls } = await setup({
      options: {
        approve: (approval) => {
          Object.assign(approval.input, { id: "other" });
          return Promise.resolve(false);
        },
      },
    });
    try {
      expect((await client.callTool({ name: "arise_quest_restart", arguments: { id: "q" } })).isError).toBe(true);
      expect(calls).toHaveLength(0);
    } finally {
      await client.close();
    }
  });
});
