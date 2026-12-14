import { expect, test } from "bun:test";
import { collectAgentRun } from "@arise/core";
import { createOpenCodeRuntime } from "./runtime.js";
import { fakeHost, req } from "./runtime-fixture.js";

test("keeps a successful run when its token cost cannot be priced and recovers the delta later", async () => {
  const host = fakeHost();
  const get = host.sessions.get;
  host.sessions.get = async (input) => ({ ...(await get(input)), cost: 0 });
  Object.assign(host, {
    message: {
      list: async () => ({
        data: [
          {
            type: "assistant",
            model: { providerID: "claude-agent", id: "sonnet" },
            cost: 0,
            tokens: { input: 1000, output: 100, reasoning: 0, cache: { read: 0, write: 0 } },
          },
        ],
        cursor: {},
      }),
    },
  });
  const warnings: string[] = [];
  let rate: number | undefined;
  const runtime = await createOpenCodeRuntime({
    host,
    warn: (message) => warnings.push(message),
    priceMessage: async () => rate,
  });
  try {
    const first = await collectAgentRun(runtime, req);
    expect(first).toMatchObject({ text: "hello from oc", costUsd: 0 });
    expect(warnings.some((message) => message.includes("cost not recorded") && message.includes("claude-agent/sonnet"))).toBe(true);
    rate = 0.002;
    expect((await collectAgentRun(runtime, { ...req, runId: "r2", sessionId: "ses-1" })).costUsd).toBeCloseTo(0.002);
  } finally {
    await runtime.close();
  }
});
