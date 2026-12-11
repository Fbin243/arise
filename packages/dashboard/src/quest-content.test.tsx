import { afterAll, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { TranscriptSessionView } from "./TranscriptPanel";
import type { QuestStep, TimelineTransition, TranscriptSession } from "./api";
import { Detail } from "./pages/QuestDetail";
import { QuestTimeline } from "./components/QuestTimeline";
import { ExecutionTimeline } from "./components/ExecutionTimeline";
import { transcriptTurns } from "./transcript";
import { EventsTable } from "./components/EventsTable";
import { ExpandableText } from "./components/ExpandableText";
import { ExpandableMarkdown } from "./components/Markdown";
import { iconTarget } from "./tooltip";
import { PageFindSources, type FindSource } from "./page-find-index";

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
    { kind: "prompt", ts: 1, text: "Prompt body\nPrompt detail", truncated: false },
    { kind: "reasoning", ts: 2, text: "Reasoning", truncated: false },
    { kind: "tool", ts: 3, name: "shell", summary: "Run tests", input: "", output: "", status: "completed", truncated: false },
  ] };
  try {
    await act(async () => root.render(<TranscriptSessionView session={session} active />));
    const details = container.querySelector<HTMLDetailsElement>("[data-transcript-entry='0'] details");
    const summary = details?.querySelector("summary");
    expect(details?.open).toBe(false);
    expect(summary?.textContent).toBe("promptPrompt body");
    expect(container.textContent).not.toContain("Prompt detail");
    expect(summary?.classList.contains("list-none")).toBe(true);
    expect(summary?.classList.contains("[&::-webkit-details-marker]:hidden")).toBe(true);
    const badge = summary?.querySelector("span");
    expect(badge?.textContent).toBe("prompt");
    expect(badge?.classList.contains("text-prompt") && badge.classList.contains("border-prompt/60")).toBe(true);
    await act(async () => summary?.click());
    expect(details?.open).toBe(true);
    expect(details?.querySelector("pre.text-prompt")?.textContent).toBe("Prompt body\nPrompt detail");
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
  expect(container.querySelector("details")).toBeNull();
  expect(container.querySelector("button")?.textContent).toBe("Show more events (2)");
  expect(container.querySelectorAll("tbody tr")).toHaveLength(3);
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
    const back = container.querySelector<HTMLButtonElement>('button[aria-label="Back to Kanban"]');
    expect(back?.title).toBe("Back to Kanban");
    expect(back?.hasAttribute("data-icon-button")).toBe(true);
    expect(back?.hasAttribute("data-back")).toBe(true);
    expect(back?.getAttribute("data-shortcut-action")).toBe("back");
    expect(back?.querySelector("svg")).not.toBeNull();
    expect(back?.textContent).not.toContain("←");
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
    <QueryClientProvider client={client}><QuestTimeline questId="q" live={false} steps={[]} /></QueryClientProvider>,
  );
  expect(html).toContain("Timeline");
  expect(html).toContain("implement");
  expect(html).toContain("3s");
  expect(html).toContain("0.350");
  expect(html).toContain("rotate-45 rounded-xs bg-current");
  expect(html).not.toContain(">Costs<");
  client.clear();
});

const timelineStep = (id: string, kind: string, bot: string | null, sessionIds: string[]): QuestStep => ({
  id, kind, bot, sessionIds, stage: id, needs: [], on: {}, status: "success", attempts: 1, detail: null, outputFile: null, input: null, outputs: null, updatedAt: null,
  enteredAt: null, loops: { fail: 0, revise: 0, timeout: 0 }, retries: 0, resumes: 0, timeoutMin: null, maxWaitMin: null,
});
const timelineMove = (id: number, stepId: string, to: TimelineTransition["to"], at: number): TimelineTransition => ({ id, stepId, to, at, from: "ready", event: "start", sinceStart: 0 });

test("timeline splits a reused session only when another step ran, keeping job results in the run", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { enabled: false } } });
  client.setQueryData(["registry", "list", "agents", null], { items: [{ id: "builder", value: { avatar: { animal: "owl", color: "ember" } } }] });
  const container = document.createElement("div");
  const root = createRoot(container);
  const turns = transcriptTurns([{
    sessionId: "reused-session", agent: "builder", title: "Build", created: 1000, cost: 1,
    entries: [
      { kind: "prompt", ts: 1000, text: "First attempt", truncated: false },
      ...Array.from({ length: 10_000 }, (_, index) => ({ kind: "text" as const, ts: index + 1001, text: `history ${index}`, truncated: false })),
      { kind: "prompt", ts: 20_000, text: "Resume attempt", truncated: false },
      { kind: "prompt", ts: 20_001, text: "<background-result id=\"sh_1\" state=\"completed\" command=\"make\">\nok\n</background-result>", truncated: false },
      { kind: "prompt", ts: 20_002, text: "Follow up", truncated: false },
    ],
  }]);
  const timeline = {
    steps: [timelineStep("build", "agent", "builder", ["reused-session"]), timelineStep("check", "script", null, [])],
    transitions: [
      timelineMove(1, "build", "running", 999), timelineMove(2, "build", "succeeded", 15_000),
      timelineMove(3, "check", "running", 15_001), timelineMove(4, "check", "succeeded", 15_002),
      timelineMove(5, "build", "running", 19_999), timelineMove(6, "build", "succeeded", 30_000),
    ],
  };
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><ExecutionTimeline questId="q" turns={turns} timeline={timeline} activeAgents={undefined} /></QueryClientProvider>));
    expect(container.querySelectorAll("[data-log-session]")).toHaveLength(2);
    expect(container.querySelectorAll("[data-transcript-turn]")).toHaveLength(3);
    expect(container.querySelectorAll("svg[data-animal='owl'][data-palette='ember']")).toHaveLength(2);
    expect(container.querySelector("[data-transcript-anchor='summary'] svg")?.getAttribute("aria-label")).toBe("builder avatar (owl)");
    expect(container.querySelector("[data-transcript-turn]")?.classList.contains("before:left-7")).toBe(true);
    expect(container.querySelector("[data-timeline-marker]")?.classList.contains("size-8")).toBe(true);
    expect(container.querySelector("[data-transcript-turn]")?.classList.contains("pb-1")).toBe(true);
    for (const heading of container.querySelectorAll("[data-transcript-anchor='summary']")) {
      expect(heading.parentElement?.classList.contains("border-l-2")).toBe(false);
      expect(heading.tagName).toBe("DIV");
      expect(heading.classList.contains("sticky")).toBe(false);
      expect(heading.textContent).not.toContain("Toggle logs");
    }
    expect(container.textContent).toContain("last log");
    expect(container.querySelectorAll("[title='session reused-session']")).toHaveLength(2);
    expect(container.textContent).toContain("part 1");
    expect(container.textContent).toContain("part 2 · 3 prompts · 1 job result");
    const headings = [...container.querySelectorAll<HTMLButtonElement>("[data-timeline-toggle]")];
    expect(headings.map((node) => node.getAttribute("aria-expanded"))).toEqual(["false", "false", "true"]);
    expect(container.textContent).toContain("Resume attempt");
    expect(container.textContent).not.toContain("history 9999");
    await act(async () => headings[0]?.click());
    expect(headings.map((node) => node.getAttribute("aria-expanded"))).toEqual(["true", "false", "false"]);
    expect(container.textContent).not.toContain("Resume attempt");
    expect(container.textContent).toContain("history 9999");
    expect(container.textContent).not.toContain("history 0");
    expect(container.textContent).toContain("Show more logs");
    expect(container.querySelectorAll("[data-transcript-anchor]").length).toBeLessThan(100);
    expect(container.querySelectorAll("[data-transcript-turn] > details")).toHaveLength(0);
  } finally {
    await act(async () => root.unmount());
    client.clear();
  }
});

test("timeline row clicks reveal input and output without a separate dropdown, defaulting to the latest row", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { enabled: false } } });
  const container = document.createElement("div");
  const root = createRoot(container);
  const timeline = {
    steps: [
      { ...timelineStep("check", "script", null, []), input: '{\n  "shell": "make test"\n}', detail: "tests passed", outputs: '{\n  "count": 3\n}' },
      { ...timelineStep("gate", "approval", null, []), status: "wait" as const, input: '{\n  "message": "Ship it?"\n}' },
      timelineStep("quiet", "wait", null, []),
    ],
    transitions: [
      timelineMove(1, "check", "running", 1000), timelineMove(2, "check", "failed", 1100),
      timelineMove(3, "check", "running", 1200), timelineMove(4, "check", "succeeded", 1300),
      timelineMove(5, "quiet", "running", 1400), timelineMove(6, "gate", "running", 1500),
    ],
  };
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><ExecutionTimeline questId="q" turns={[]} timeline={timeline} activeAgents={undefined} /></QueryClientProvider>));
    expect(container.querySelectorAll("[data-step-io='check']")).toHaveLength(1);
    const check = container.querySelector("[data-step-io='check']");
    expect(check?.closest("[data-transcript-turn]")?.textContent).toContain("run 2");
    expect(check?.querySelector("summary")).toBeNull();
    expect(check?.textContent).toBe("");
    const headings = [...container.querySelectorAll<HTMLButtonElement>("[data-timeline-toggle]")];
    expect(headings.map((node) => node.getAttribute("aria-expanded"))).toEqual(["false", "false", "false", "true"]);
    expect(container.querySelector("[data-step-io='gate'] summary")).toBeNull();
    expect(container.querySelector("[data-step-io='gate']")?.textContent).toContain("Ship it?");
    await act(async () => headings[1]?.click());
    expect(headings.map((node) => node.getAttribute("aria-expanded"))).toEqual(["false", "true", "false", "false"]);
    expect(check?.textContent).toContain("make test");
    expect(check?.textContent).toContain("tests passed");
    expect(check?.textContent).toContain("\"count\": 3");
    expect(container.querySelector("[data-step-io='gate']")?.textContent).toBe("");
    await act(async () => headings[1]?.click());
    expect(check?.textContent).toBe("");
    expect(headings.every((node) => node.getAttribute("aria-expanded") === "false")).toBe(true);
    expect(container.querySelector("[data-step-io='quiet']")).toBeNull();
  } finally {
    await act(async () => root.unmount());
    client.clear();
  }
});

test("search opens collapsed timeline logs and step values without losing the user's choice on refresh", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { enabled: false } } });
  const container = document.createElement("div");
  const root = createRoot(container);
  const sources = new Set<FindSource>();
  const turns = transcriptTurns([{ sessionId: "s", agent: "builder", title: "", created: 1000, cost: 0, entries: [{ kind: "text", ts: 1000, text: "Hidden historical log", truncated: false }] }]);
  const timeline = {
    steps: [timelineStep("build", "agent", "builder", ["s"]), { ...timelineStep("check", "script", null, []), detail: "Hidden step output" }],
    transitions: [timelineMove(1, "build", "running", 999), timelineMove(2, "build", "succeeded", 1500), timelineMove(3, "check", "running", 2000)],
  };
  const render = () => root.render(<QueryClientProvider client={client}><PageFindSources.Provider value={sources}><ExecutionTimeline questId="q" turns={turns} timeline={{ ...timeline }} activeAgents={undefined} /></PageFindSources.Provider></QueryClientProvider>);
  const find = (query: string) => [...sources].flatMap((source) => [...source.matches(query)].flat());
  try {
    await act(async () => render());
    expect(container.textContent).not.toContain("Hidden historical log");
    const matches = find("Hidden historical log");
    expect(matches).toHaveLength(1);
    await act(async () => matches[0]?.reveal?.());
    expect(container.textContent).toContain("Hidden historical log");
    expect(container.textContent).not.toContain("Hidden step output");
    await act(async () => render());
    expect(container.textContent).toContain("Hidden historical log");
    const output = find("Hidden step output");
    expect(output).toHaveLength(1);
    await act(async () => output[0]?.reveal?.());
    expect(container.textContent).toContain("Hidden step output");
    expect(container.textContent).not.toContain("Hidden historical log");
  } finally {
    await act(async () => root.unmount());
    client.clear();
  }
});

test("timeline follows new latest rows until manually selected and resets selection for another quest", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { enabled: false } } });
  const container = document.createElement("div");
  const root = createRoot(container);
  const steps = ["first", "second", "third"].map((id) => ({ ...timelineStep(id, "script", null, []), detail: `${id} result` }));
  const transitions = steps.map((step, index) => timelineMove(index + 1, step.id, "succeeded", index + 1000));
  const render = (questId: string, length: number) => root.render(<QueryClientProvider client={client}><ExecutionTimeline questId={questId} turns={[]} timeline={{ steps, transitions: transitions.slice(0, length) }} activeAgents={undefined} /></QueryClientProvider>);
  try {
    await act(async () => render("q", 1));
    expect(container.textContent).toContain("first result");
    await act(async () => render("q", 2));
    expect(container.textContent).not.toContain("first result");
    expect(container.textContent).toContain("second result");
    await act(async () => container.querySelector<HTMLButtonElement>("[data-timeline-toggle]")?.click());
    await act(async () => render("q", 3));
    expect(container.textContent).toContain("first result");
    expect(container.textContent).not.toContain("third result");
    await act(async () => render("other", 3));
    expect(container.textContent).not.toContain("first result");
    expect(container.textContent).toContain("third result");
  } finally {
    await act(async () => root.unmount());
    client.clear();
  }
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
    expect(container.textContent).toContain("Older message");
    expect(container.querySelectorAll("time")).toHaveLength(5);
    expect(container.querySelector("time")?.getAttribute("dateTime")).toBe(new Date(1).toISOString());
    expect(container.querySelector("time")?.getAttribute("title")?.trim().length).toBeGreaterThan(0);
    const name = container.querySelector("summary[title]");
    expect(name?.className).toContain("whitespace-nowrap");
    expect([...container.querySelectorAll("summary")].some((element) => element.textContent?.startsWith("Earlier logs"))).toBe(false);
    const reasoning = container.querySelector("[data-transcript-anchor='2:reasoning:0']");
    expect(reasoning?.querySelector("span")?.textContent).toBe("reasoning");
    expect(reasoning?.querySelector("details")).toBeNull();
    expect(reasoning?.querySelector("pre")).toBeNull();
    expect(reasoning?.querySelector("summary")).toBeNull();
    expect(reasoning?.querySelector("[data-find-document='1:text']")?.textContent).toBe("Considered alternatives");
    const tool = container.querySelector<HTMLDetailsElement>("[data-transcript-entry='4'] details");
    if (!tool) throw new Error("Missing tool details");
    expect(tool.open).toBe(false);
    const toolSummary = tool.querySelector("[data-find-document='4:summary']");
    expect(toolSummary?.textContent).toBe(summary);
    expect(toolSummary?.className).toContain("truncate");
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
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
