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
import { ExpandableMarkdown } from "./components/Markdown";
import { iconTarget } from "./tooltip";

const window = new Window({ url: "http://quest.test" });
const originals = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  window, document: window.document, HTMLElement: window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true,
  Element: window.Element,
})) {
  originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}
const { createRoot } = await import("react-dom/client");

for (const markdown of [false, true]) {
  for (const newline of ["\n", "\r\n"]) {
    const cases = [[99, false], [100, false], [101, false], [100, true], [101, true]] as const;
    test.each(cases)(`${markdown ? "Markdown" : "plain text"} with ${newline === "\n" ? "LF" : "CRLF"}, %i lines, final newline: %s`, async (count, terminated) => {
      const container = document.createElement("div");
      const root = createRoot(container);
      const lines = Array.from({ length: count }, (_, index) => count === 101 ? String(index + 1) : `Line ${index + 1}`);
      const ending = terminated ? newline : "";
      const text = lines.join(newline) + ending;
      const full = markdown ? lines.join(newline) : text;
      try {
        await act(async () => root.render(markdown ? <ExpandableMarkdown text={text} selected={0} /> : <ExpandableText text={text} />));
        if (count <= 100) {
          expect(container.textContent).toBe(full);
          expect(container.querySelector("button")).toBeNull();
          return;
        }
        const button = container.querySelector("button");
        const label = markdown ? "Show full message" : "Show full value";
        expect(button?.textContent).toBe("...");
        expect(button?.getAttribute("aria-label")).toBe(label);
        expect(button?.classList.contains("icon-action")).toBe(true);
        expect(button?.title).toBe(label);
        expect(iconTarget(button)).toBe(button);
        const head = lines.slice(0, 50).join(newline);
        const tail = lines.slice(-50).join(newline);
        if (markdown) {
          expect(container.querySelector("p")?.textContent).toBe(head);
        } else {
          expect(container.textContent).toBe(`${head}${newline}...${newline}${tail}${ending}`);
        }
        await act(async () => button?.click());
        expect(container.textContent).toBe(full);
        expect(container.querySelector("button")).toBeNull();
      } finally {
        await act(async () => root.unmount());
      }
    });
  }
}

test("a prompt alone suppresses its marker and toggles its deferred, distinctly colored body", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const session: TranscriptSession = { sessionId: "s", agent: "worker", title: "Work", created: 1, cost: 0, entries: [
    { kind: "prompt", ts: 1, text: "Prompt body", truncated: false },
    { kind: "reasoning", ts: 2, text: "Reasoning", truncated: false },
    { kind: "tool", ts: 3, name: "shell", summary: "Run tests", input: "", output: "", status: "completed", truncated: false },
  ] };
  try {
    await act(async () => root.render(<TranscriptSessionView session={session} active />));
    const details = container.querySelector<HTMLDetailsElement>("[data-transcript-entry='0'] details");
    const summary = details?.querySelector("summary");
    expect(details?.open).toBe(false);
    expect(container.textContent).not.toContain("Prompt body");
    expect(summary?.classList.contains("list-none")).toBe(true);
    expect(summary?.classList.contains("[&::-webkit-details-marker]:hidden")).toBe(true);
    expect(container.querySelector("[data-transcript-entry='2'] summary")?.classList.contains("list-none")).toBe(false);
    expect(summary?.querySelector(".text-prompt.border-prompt")?.textContent).toBe("prompt");
    await act(async () => summary?.click());
    expect(details?.open).toBe(true);
    expect(details?.querySelector("pre.text-prompt")?.textContent).toBe("Prompt body");
    expect(container.querySelectorAll("[data-transcript-entry]:not([data-transcript-entry='0']) .text-prompt")).toHaveLength(0);
    await act(async () => summary?.click());
    expect(details?.open).toBe(false);
    expect(details?.querySelector("pre")).toBeNull();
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
  const longValue = (middle: string) => `${"visible preview line\n".repeat(50)}${middle}${"\nlast preview line".repeat(50)}`;
  const summary = longValue("Summary middle");
  const input = longValue("bun test");
  const output = longValue("Tests passed");
  const session: TranscriptSession = {
    sessionId: "s", agent: "very-long-agent-name", title: "Work", created: 1, cost: 0,
    entries: [
      { kind: "text", ts: 1, text: "Older message", truncated: false },
      { kind: "reasoning", ts: 2, text: "Considered alternatives", truncated: false },
      { kind: "text", ts: 3, text: "first\nsecond", truncated: false },
      { kind: "text", ts: 4, text: "Latest message", truncated: false },
      { kind: "tool", ts: 5, name: "shell", summary, input, output, status: "completed", truncated: false },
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
    const tool = container.querySelector<HTMLDetailsElement>("[data-transcript-entry='4'] details");
    if (!tool) throw new Error("Missing tool details");
    expect(tool.open).toBe(false);
    const toolSummary = tool.querySelector("[data-find-document='4:summary']");
    expect(toolSummary?.textContent).not.toContain("Summary middle");
    expect(toolSummary?.querySelector("button")?.textContent).toBe("...");
    expect(tool.textContent).not.toContain("bun test");
    expect(tool.textContent).not.toContain("Tests passed");
    await act(async () => tool.querySelector("summary")?.click());
    expect(tool.open).toBe(true);
    const values = [...tool.querySelectorAll("pre")];
    expect(values).toHaveLength(2);
    for (const [body, full] of values.map((body, i) => [body, i === 0 ? input : output] as const)) {
      expect(body.textContent).not.toBe(full);
      expect(body.querySelector("button")?.textContent).toBe("...");
      await act(async () => body.querySelector("button")?.click());
      expect(body.textContent).toBe(full);
    }
    await act(async () => toolSummary?.querySelector("button")?.click());
    expect(toolSummary?.textContent).toBe(summary);
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
