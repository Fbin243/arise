import { afterAll, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TranscriptSessionView } from "./TranscriptPanel";
import type { TranscriptSession } from "./api";
import { Detail } from "./pages/QuestDetail";
import { QuestTimeline } from "./components/QuestTimeline";
import { EventsTable } from "./components/EventsTable";
import { ExpandableText } from "./components/ExpandableText";

const window = new Window({ url: "http://quest.test" });
const originals = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  window, document: window.document, HTMLElement: window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true,
})) {
  originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}
const { createRoot } = await import("react-dom/client");

test("long values show both ends and expand the missing middle on demand", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const text = "start" + "a".repeat(300) + "hidden-middle" + "b".repeat(300) + "end";
  try {
    await act(async () => root.render(<ExpandableText text={text} />));
    expect(container.textContent).toStartWith("start");
    expect(container.textContent).toEndWith("end");
    expect(container.textContent).not.toContain("hidden-middle");
    await act(async () => container.querySelector("button")?.click());
    expect(container.textContent).toBe(text);
  } finally {
    await act(async () => root.unmount());
  }
});

test("only the active agent starts expanded and completion collapses its session", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const session: TranscriptSession = { sessionId: "s", agent: "worker", title: "Work", created: 1, cost: 0, entries: [] };
  try {
    await act(async () => root.render(<TranscriptSessionView session={session} />));
    expect(container.querySelector("details")?.open).toBe(false);
    await act(async () => root.render(<TranscriptSessionView session={session} active />));
    expect(container.querySelector("details")?.open).toBe(true);
    await act(async () => root.render(<TranscriptSessionView session={session} active={false} />));
    expect(container.querySelector("details")?.open).toBe(false);
  } finally {
    await act(async () => root.unmount());
  }
});

test("events retain history collapsed and show only three recent rows by default", () => {
  const events = Array.from({ length: 5 }, (_, i) => ({ id: String(i), kind: "stage", detail: `Event ${i}`, ts: i * 1000 }));
  const container = document.createElement("div");
  container.innerHTML = renderToStaticMarkup(<EventsTable events={events} />);
  const older = container.querySelector("details");
  expect(older?.open).toBe(false);
  expect(older?.querySelector("summary")?.textContent).toBe("Earlier events (2)");
  expect(older?.querySelectorAll("tbody tr")).toHaveLength(0);
  expect(container.querySelector(":scope > div > div tbody")?.querySelectorAll("tr")).toHaveLength(3);
  expect(container.textContent).not.toContain("Event 0");
  expect(container.textContent).toContain("Event 4");
});

afterAll(async () => {
  for (const [key, descriptor] of originals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  await window.happyDOM.close();
});

test("quest detail is inline content with an always available Kanban back action", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { enabled: false } } });
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><Detail id="missing" onClose={() => undefined} /></QueryClientProvider>));
    expect(container.querySelector('[aria-label="Quest detail"]')).not.toBeNull();
    expect(container.textContent).toContain("Back to Kanban");
    expect(container.querySelector("dialog,.fixed")).toBeNull();
    expect(document.body.style.overflow).toBe("");
  } finally {
    await act(async () => root.unmount());
    client.clear();
  }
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

test("unified logs keep tool input and output collapsed until explicitly expanded", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const session: TranscriptSession = {
    sessionId: "s", agent: "very-long-agent-name", title: "Work", created: 1, cost: 0,
    entries: [
      { kind: "text", ts: 1, text: "Older message", truncated: false },
      { kind: "reasoning", ts: 2, text: "Considered alternatives", truncated: false },
      { kind: "text", ts: 3, text: "first\nsecond", truncated: false },
      { kind: "text", ts: 4, text: "Latest message", truncated: false },
      { kind: "tool", ts: 5, name: "shell", summary: "Run tests", input: "bun test", output: "Tests passed", status: "completed", truncated: false },
    ],
  };
  try {
    await act(async () => root.render(<TranscriptSessionView session={session} />));
    expect(container.textContent).not.toContain("Considered alternatives");
    expect(container.textContent).not.toContain("Older message");
    expect(container.querySelectorAll("time")).toHaveLength(0);
    await act(async () => container.querySelector("summary")?.click());
    expect(container.textContent).toContain("first\nsecond");
    expect(container.querySelectorAll("time")).toHaveLength(3);
    expect(container.querySelector("time")?.getAttribute("dateTime")).toBe(new Date(3).toISOString());
    expect(container.querySelector("time")?.textContent?.trim().length).toBeGreaterThan(0);
    const name = container.querySelector("summary[title]");
    expect(name?.className).toContain("truncate");
    expect(name?.className).toContain("whitespace-nowrap");
    const older = [...container.querySelectorAll("details")].find((element) => element.querySelector("summary")?.textContent === "Earlier logs (2)");
    if (!older) throw new Error("Missing older logs toggle");
    expect(older.open).toBe(false);
    expect(older.querySelector("[data-transcript-anchor='2:reasoning:0']")).toBeNull();
    await act(async () => older.querySelector("summary")?.click());
    expect(older.open).toBe(true);
    expect(container.textContent).toContain("Older message");
    const reasoning = older.querySelector("[data-transcript-anchor='2:reasoning:0']");
    expect(reasoning?.querySelector("span")?.textContent).toBe("reasoning");
    expect(reasoning?.querySelector("pre")?.textContent).toBe("Considered alternatives");
    expect(container.querySelectorAll("time")).toHaveLength(5);
    const tool = [...container.querySelectorAll("details")].find((element) => element.querySelector(":scope > summary")?.textContent?.includes("Run tests"));
    expect(tool?.open).toBe(false);
    expect(tool?.querySelector("summary")?.textContent).toContain("Run tests");
    if (!tool) throw new Error("Missing tool details");
    expect(tool.textContent).not.toContain("bun test");
    expect(tool.textContent).not.toContain("Tests passed");
    await act(async () => tool.querySelector("summary")?.click());
    expect(tool.open).toBe(true);
    expect(tool.textContent).toContain("bun test");
    expect(tool.textContent).toContain("Tests passed");
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
