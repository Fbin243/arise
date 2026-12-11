import { expect, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import type { QuestStep } from "../api";
import { ExecutionTimeline, type ExecutionTimelineData } from "./ExecutionTimeline";

const step: QuestStep = {
  id: "build", stage: "build", kind: "script", bot: null, needs: [], on: {}, status: "success",
  attempts: 1, detail: null, outputFile: null, input: null, outputs: null, updatedAt: 20, enteredAt: 10,
  loops: { fail: 0, revise: 0, timeout: 0 }, retries: 0, resumes: 0, timeoutMin: null, maxWaitMin: null, sessionIds: [],
};

function timeline(costs: ExecutionTimelineData["costs"]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  try {
    return renderToStaticMarkup(<QueryClientProvider client={client}>
      <ExecutionTimeline questId="quest" turns={[]} activeAgents={undefined} timeline={{
        steps: [step], costs,
        transitions: [
          { id: 1, stepId: "build", from: "pending", to: "running", at: 10, event: "start", sinceStart: 0 },
          { id: 2, stepId: "build", from: "running", to: "succeeded", at: 20, event: "finish", sinceStart: 10 },
        ],
      }} />
    </QueryClientProvider>);
  } finally {
    client.clear();
  }
}

test("execution headings sum only costs recorded for their step, even without transcript turns", () => {
  const html = timeline([{ step: "build", usd: 0.002 }, { step: "build", usd: 0.005 }, { step: "other", usd: 10 }, { step: null, usd: 20 }]);
  expect(html).toContain("$0.007");
  expect(html).not.toContain("$10.000");
  expect(html).not.toContain("$20.000");
  expect(html).toContain("Recorded cost across all runs of this step");
});

test("execution headings distinguish zero, unrecorded and small recorded costs", () => {
  expect(timeline([{ step: "build", usd: 0 }])).toContain("$0.000");
  expect(timeline([])).toContain("Cost not recorded");
  expect(timeline(undefined)).toContain("Cost not recorded");
  expect(timeline([{ step: "build", usd: 0.0001 }])).toContain("&lt;$0.001");
});
