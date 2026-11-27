import { afterAll, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TranscriptSessionView } from "./TranscriptPanel";
import type { TranscriptSession } from "./api";
import { Detail } from "./pages/QuestDetail";
import { QuestTimeline } from "./components/QuestTimeline";

const window = new Window({ url: "http://quest.test" });
const originals = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  window, document: window.document, HTMLElement: window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true,
})) {
  originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}
const { createRoot } = await import("react-dom/client");

afterAll(async () => {
  for (const [key, descriptor] of originals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  await window.happyDOM.close();
});

test("quest detail is inline content with an always available Kanban back action", () => {
  const client = new QueryClient();
  const html = renderToStaticMarkup(<QueryClientProvider client={client}><Detail id="missing" onClose={() => undefined} /></QueryClientProvider>);
  expect(html).toContain('aria-label="Quest detail"');
  expect(html).toContain("Back to Kanban");
  expect(html).not.toContain("<dialog");
  expect(html).not.toContain("fixed");
  expect(document.body.style.overflow).toBe("");
  client.clear();
});

test("timeline shows step elapsed time and accumulated retry costs in a single section", () => {
  const client = new QueryClient();
  client.setQueryData(["timeline", "q"], {
    transitions: [
      { id: 1, stepId: "implement", from: "pending", to: "running", event: "start", at: 1000, sinceStart: 0 },
      { id: 2, stepId: "implement", from: "running", to: "succeeded", event: "done", at: 4000, sinceStart: 3000 },
    ],
    costs: [{ step: "implement", usd: 0.12 }, { step: "implement", usd: 0.23 }],
  });
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}><QuestTimeline questId="q" live={false} now={5000} /></QueryClientProvider>,
  );
  expect(html).toContain("Timeline");
  expect(html).toContain("implement");
  expect(html).toContain("3s");
  expect(html).toContain("0.350");
  expect(html).not.toContain(">Costs<");
  client.clear();
});

test("unified logs omit thoughts, retain older entries and expand recent tool output", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const session: TranscriptSession = {
    sessionId: "s", agent: "very-long-agent-name", title: "Work", created: 1, cost: 0,
    entries: [
      { kind: "text", ts: 1, text: "Older message", truncated: false },
      { kind: "reasoning", ts: 2, text: "Private thought", truncated: false },
      { kind: "text", ts: 3, text: "first\nsecond", truncated: false },
      { kind: "text", ts: 4, text: "Latest message", truncated: false },
      { kind: "tool", ts: 5, name: "shell", summary: "Run tests", input: "bun test", output: "Tests passed", status: "completed", truncated: false },
    ],
  };
  try {
    await act(async () => root.render(<TranscriptSessionView session={session} />));
    expect(container.textContent).not.toContain("Private thought");
    expect(container.textContent).toContain("Older message");
    expect(container.textContent).toContain("first\nsecond");
    const name = container.querySelector("summary[title]");
    expect(name?.className).toContain("truncate");
    expect(name?.className).toContain("whitespace-nowrap");
    const older = [...container.querySelectorAll("details")].find((element) => element.querySelector("summary")?.textContent === "Earlier logs (1)");
    if (!older) throw new Error("Missing older logs toggle");
    expect(older.open).toBe(false);
    await act(async () => older.querySelector("summary")?.click());
    expect(older.open).toBe(true);
    const tool = [...container.querySelectorAll("details")].find((element) => element.querySelector(":scope > summary")?.textContent?.includes("Run tests"));
    expect(tool?.open).toBe(true);
    expect(tool?.textContent).toContain("Tests passed");
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
