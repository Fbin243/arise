import { afterAll, expect, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Window } from "happy-dom";
import { renderToStaticMarkup } from "react-dom/server";
import type { api, TimelineTransition } from "../api";
import { QuestTimeline } from "./QuestTimeline";

type Timeline = Awaited<ReturnType<typeof api.timeline>>;
const window = new Window();

afterAll(async () => {
  await window.happyDOM.close();
});

function transition(id: number, stepId: string, to: TimelineTransition["to"], at: number): TimelineTransition {
  return { id, stepId, from: "pending", to, event: "test", at, sinceStart: at - 1000 };
}

function cost(step: string | null, usd: number): Timeline["costs"][number] {
  return { agent: "worker", model: "model", step, session_id: "shared", usd, tokens: 10 };
}

function renderTimeline(data: Timeline, stepId: string | null = null) {
  const client = new QueryClient({ defaultOptions: { queries: { enabled: false } } });
  client.setQueryData(["timeline", "q"], data);
  const container = window.document.createElement("div");
  try {
    container.innerHTML = renderToStaticMarkup(
      <QueryClientProvider client={client}><QuestTimeline questId="q" live={false} now={5000} stepId={stepId} /></QueryClientProvider>,
    );
    return container;
  } finally {
    client.clear();
  }
}

function rows(container: ReturnType<typeof renderTimeline>) {
  return [...container.querySelectorAll('[aria-label="Step timeline"] li')].map((row) => row.textContent);
}

test("started rows distinguish recorded zero, missing costs and sub-cent values without showing pending steps", () => {
  const container = renderTimeline({
    transitions: [
      transition(1, "zero", "running", 1000), transition(2, "missing", "running", 1000),
      transition(3, "small", "running", 1000), transition(4, "tiny", "running", 1000),
      transition(5, "pending-only", "pending", 1000), transition(6, "zero", "succeeded", 4000),
    ],
    costs: [cost("zero", 0), cost("small", 0.003), cost("tiny", 0.00001)],
  });
  expect(rows(container)).toEqual([
    "zero3s · $0.000", "missing3s · Cost not recorded", "small3s · $0.003", "tiny3s · <$0.001",
  ]);
  expect(container.textContent).not.toContain("pending-only");
  expect(container.querySelector('[aria-label="Step timeline"]')?.className).toContain("_max-content]");
  expect(container.querySelector('[aria-label="Step timeline"] li')?.className).toContain("grid-cols-subgrid");
});

test("rows sum repeated runs by step rather than shared session and focused totals stay scoped", () => {
  const data: Timeline = {
    transitions: [
      transition(1, "build", "running", 1000), transition(2, "review", "running", 1000),
      transition(3, "build", "failed", 2000), transition(4, "build", "running", 3000),
      transition(5, "build", "succeeded", 4000),
    ],
    costs: [cost("build", 0.12), cost("build", 0.23), cost("review", 0.5), cost(null, 0.1)],
  };
  const all = renderTimeline(data);
  expect(rows(all)).toEqual(["build2s · $0.350", "review3s · $0.500"]);
  expect(all.textContent).toContain("3s · $0.950");
  expect(all.textContent).toContain("Not assigned to a step: $0.100");
  const focused = renderTimeline(data, "build");
  expect(rows(focused)).toEqual(["build2s · $0.350"]);
  expect(focused.textContent).toContain("3s · $0.350");
  expect(focused.textContent).not.toContain("review");
  expect(focused.textContent).not.toContain("Not assigned");
});

test("cost-only history retains totals and unassigned information without inventing intervals or rows", () => {
  const data: Timeline = { transitions: [], costs: [cost("build", 0.2), cost(null, 0.05)] };
  const all = renderTimeline(data);
  expect(all.textContent).toContain("No step has started yet.");
  expect(all.textContent).toContain("$0.250");
  expect(all.textContent).toContain("Not assigned to a step: $0.050");
  expect(all.querySelector('[aria-label="Step timeline"]')).toBeNull();
  expect(all.querySelector('[role="img"]')).toBeNull();
  expect(all.textContent).not.toContain("0s");
  const focused = renderTimeline(data, "build");
  expect(focused.textContent).toContain("$0.200");
  expect(focused.textContent).not.toContain("$0.250");
  expect(focused.textContent).not.toContain("Not assigned");
  expect(rows(focused)).toEqual([]);
});

test("a focused pending step has no timeline row or fabricated cost summary", () => {
  const container = renderTimeline({
    transitions: [transition(1, "pending", "pending", 1000), transition(2, "started", "running", 2000)],
    costs: [cost("started", 1)],
  }, "pending");
  expect(container.textContent).toContain("This step has not started yet.");
  expect(rows(container)).toEqual([]);
  expect(container.textContent).not.toContain("$");
  expect(container.textContent).not.toContain("Cost not recorded");
});
