import { afterAll, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createApiClient } from "@arise/client";
import { TranscriptPanel, TranscriptSessionView } from "./TranscriptPanel";
import { setHttpClient, type TranscriptEntry, type TranscriptSession } from "./api";
import { formatDateTime } from "./time";

const window = new Window({ url: "http://transcript.test" });
const originals = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  window, document: window.document, HTMLElement: window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true,
})) {
  originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}
const { createRoot } = await import("react-dom/client");

const session: TranscriptSession = { sessionId: "s1", agent: "builder", title: "Work", created: 1000, cost: 12.345, entries: [] };
const tool: TranscriptEntry = {
  kind: "tool", ts: 1100, name: "task", summary: "Inspect changes", input: "", output: "", status: "running", truncated: false,
};

afterAll(async () => {
  for (const [key, descriptor] of originals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  await window.happyDOM.close();
});

test("reasoning renders between live rows, supports expansion and is not colored by neighboring errors", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const thought = `${"a\n".repeat(50)}error considered${"\nb".repeat(50)}`;
  const entries: TranscriptEntry[] = [
    { ...tool, status: "completed" },
    { kind: "reasoning", ts: 1200, text: thought, truncated: true },
    { kind: "error", ts: 1300, text: "Standalone failure" },
  ];
  try {
    await act(async () => root.render(<TranscriptSessionView session={{ ...session, entries }} active />));
    expect([...container.querySelectorAll<HTMLElement>("[data-transcript-entry]")].map((row) => row.dataset["transcriptAnchor"])).toEqual([
      "1100:tool:0", "1200:reasoning:0", "1300:error:0",
    ]);
    const row = container.querySelector("[data-transcript-entry='1']");
    const badge = row?.querySelector("span");
    const body = row?.querySelector("[data-find-document='1:text']");
    expect(badge?.textContent).toBe("reasoning");
    expect(badge?.classList.contains("text-muted")).toBe(true);
    expect(body?.classList.contains("text-bad")).toBe(false);
    expect(body?.textContent).not.toContain("error considered");
    expect(row?.textContent).toContain("truncated");
    await act(async () => row?.querySelector<HTMLButtonElement>("button[aria-label='Show full value']")?.click());
    expect(body?.textContent).toBe(thought);
  } finally {
    await act(async () => root.unmount());
  }
});

test("a failed read colors both the tool badge and name without changing its status mark or details", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const entries: TranscriptEntry[] = [{ ...tool, name: "read", status: "error", input: "file", output: "Permission denied" }];
  try {
    await act(async () => root.render(<TranscriptSessionView session={{ ...session, entries }} active />));
    const details = container.querySelector<HTMLDetailsElement>("details details");
    const summary = details?.querySelector("summary");
    expect(summary?.firstElementChild?.textContent).toBe("tool");
    expect(summary?.querySelector("[data-find-document='0:name']")?.classList.contains("text-bad")).toBe(true);
    expect(summary?.firstElementChild?.classList.contains("text-bad")).toBe(true);
    expect(summary?.lastElementChild?.textContent).toBe("✗");
    expect(summary?.lastElementChild?.classList.contains("text-bad")).toBe(true);
    expect(details?.open).toBe(false);
    await act(async () => summary?.click());
    expect(details?.querySelector("[data-find-document='0:input']")?.textContent).toBe("file");
    expect(details?.querySelector("[data-find-document='0:output']")?.textContent).toBe("Permission denied");
  } finally {
    await act(async () => root.unmount());
  }
});

test("a standalone error colors both its label and displayed text", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const entries: TranscriptEntry[] = [{ kind: "error", ts: 1200, text: "Disconnected" }];
  try {
    await act(async () => root.render(<TranscriptSessionView session={{ ...session, entries }} active />));
    const row = container.querySelector("[data-transcript-entry='0']");
    expect(row?.querySelector("span.text-bad")?.textContent).toBe("error");
    expect(row?.querySelector("[data-find-document='0:text'].text-bad")?.textContent).toBe("Disconnected");
  } finally {
    await act(async () => root.unmount());
  }
});

test("the live tool keeps the running dots on its summary line as details arrive", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const render = (entry: TranscriptEntry) => act(async () => root.render(<TranscriptSessionView session={{ ...session, entries: [entry] }} active />));
  try {
    await render({ ...tool, summary: "" });
    expect(container.querySelector("details")?.open).toBe(true);
    const details = container.querySelector<HTMLDetailsElement>("details details");
    expect(details?.open).toBe(true);
    expect(container.querySelectorAll("[data-log-running]")).toHaveLength(1);
    expect(container.querySelector("[data-log-running] .sys-loader [data-rune='outer']") !== null).toBe(true);
    expect(details?.querySelector(".sys-loader")).toBeNull();
    expect(details?.parentElement?.classList.contains("grid-cols-1")).toBe(true);
    expect(details?.parentElement?.classList.contains("md:grid-cols-[auto_minmax(0,1fr)]")).toBe(true);
    const summary = details?.querySelector("summary");
    const status = summary?.querySelector("span[role='status'][aria-label='Running']");
    expect(status?.children).toHaveLength(3);
    expect(status?.querySelectorAll(":scope > span[aria-hidden='true']")).toHaveLength(3);
    expect(container.textContent).not.toContain("$");
    for (const snapshot of [
      { ...tool, summary: "" },
      { ...tool, summary: "", output: " \n" },
      tool,
      { ...tool, input: " Inspect\n" },
      { ...tool, input: "\t", output: " Done " },
      { ...tool, input: " Inspect\n", output: " Done " },
    ]) {
      await render(snapshot);
      expect(summary?.querySelector("[role='status']")).toBe(status);
      expect(summary?.textContent).toContain(snapshot.summary);
      expect(details?.textContent).not.toContain("Processing ...");
      expect(details?.textContent?.includes("Input")).toBe(Boolean(snapshot.input.trim()));
      expect(details?.textContent?.includes("Output")).toBe(Boolean(snapshot.output.trim()));
      expect(details?.querySelector("[data-find-document='0:input']")?.textContent).toBe(snapshot.input.trim() ? snapshot.input : undefined);
      expect(details?.querySelector("[data-find-document='0:output']")?.textContent).toBe(snapshot.output.trim() ? snapshot.output : undefined);
    }
    await render({ ...tool, input: " Inspect\n", output: " Done ", status: "completed" });
    expect(summary?.querySelector("[role='status']")).toBeNull();
    expect(summary?.lastElementChild?.textContent).toBe("✓");
    expect(details?.open).toBe(false);
    await act(async () => summary?.click());
    expect(details?.textContent).toContain("Input");
    expect(details?.textContent).toContain("Output");
    expect(details?.querySelector("[data-find-document='0:input']")?.textContent).toBe(" Inspect\n");
    expect(details?.querySelector("[data-find-document='0:output']")?.textContent).toBe(" Done ");
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

test("empty live session bodies show running dots while historical sessions keep static labels", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => root.render(<TranscriptSessionView session={session} active />));
    expect(container.querySelector("details > div > span[role='status'][aria-label='Running']")?.children).toHaveLength(3);
    expect(container.querySelector("summary [data-log-running] .sys-loader")).not.toBeNull();
    expect(container.textContent).not.toContain("Processing ...");
    const entries: TranscriptEntry[] = [
      { ...tool, summary: "", input: " \n", output: "\t" },
      { ...tool, ts: 1200, status: "completed", input: "", output: " \n" },
      { ...tool, ts: 1300, status: "error", input: "\t", output: "" },
    ];
    await act(async () => root.render(<TranscriptSessionView session={{ ...session, entries }} />));
    expect(container.querySelectorAll("[data-log-running]")).toHaveLength(0);
    expect(container.querySelector("details details")).toBeNull();
    await act(async () => container.querySelector("summary")?.click());
    const tools = [...container.querySelectorAll<HTMLDetailsElement>("details details")];
    expect(tools.map((details) => details.open)).toEqual([false, false, false]);
    expect(tools.map((details) => details.querySelector("summary")?.lastElementChild?.textContent)).toEqual(["…", "✓", "✗"]);
    await act(async () => {
      for (const details of tools) details.querySelector("summary")?.click();
    });
    expect(container.querySelector("[role='status']")).toBeNull();
    expect(container.querySelector("pre")).toBeNull();
    expect(container.textContent).not.toMatch(/Input|Output|Processing \.\.\./);
    await act(async () => root.render(<TranscriptSessionView session={session} />));
    expect(container.querySelector("[role='status']")).toBeNull();
    expect(container.textContent).toContain("No entries");
  } finally {
    await act(async () => root.unmount());
  }
});

const reviewer: TranscriptSession = { ...session, sessionId: "s2", agent: "reviewer", created: 2000, entries: [{ kind: "prompt", ts: 2000, text: "Review", truncated: false }] };

test("turn headers retain only their start timestamp through live updates and completion", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const started = Date.UTC(2026, 11, 9, 8);
  const latest = started + 60_000;
  const completed = started + 120_000;
  const first: TranscriptEntry = { ...tool, ts: started };
  const current: TranscriptSession = { ...session, entries: [first] };
  const turn = { id: "s1:0", session: current, sessionNumber: 1, turnNumber: 1, lastTurnNumber: 1, started, resumed: started, entries: current.entries, order: 1 };
  const render = (entries: TranscriptEntry[], active: boolean) => act(async () => root.render(
    <TranscriptSessionView session={{ ...current, entries }} turn={{ ...turn, entries }} active={active} isTail />,
  ));
  try {
    await render([first], true);
    const summary = container.querySelector("details > summary");
    const label = `#1builder · Work · s1 · Session 1 · Turn 1 · ${formatDateTime(started)}`;
    expect(summary?.textContent).toBe(`${label}Running`);
    expect(summary?.getAttribute("title")).toBe(label.slice(2));
    expect(summary?.querySelector("[data-log-running]")).not.toBeNull();
    await render([first, { kind: "text", ts: latest, text: "Still working", truncated: false }], true);
    expect(summary?.textContent).toBe(`${label}Running`);
    expect(summary?.getAttribute("title")).not.toContain(formatDateTime(latest));
    expect(summary?.querySelector("[data-log-running]")).not.toBeNull();
    await render([{ ...first, status: "completed" }, { kind: "text", ts: completed, text: "Finished", truncated: false }], false);
    expect(summary?.textContent).toBe(label);
    expect(summary?.getAttribute("title")).not.toContain(formatDateTime(completed));
    expect(summary?.querySelector("[data-log-running]")).toBeNull();
    expect(container.querySelector("[data-transcript-entry='0'] summary")?.lastElementChild?.textContent).toBe("✓");
    expect(container.querySelector("[data-transcript-entry='1'] time")?.textContent).toBe(formatDateTime(completed));
  } finally {
    await act(async () => root.unmount());
  }
});

test("transcript prose and plain output share title typography without changing code blocks", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const entries: TranscriptEntry[] = [
    { kind: "text", ts: 1000, text: "Normal prose with `inline code`.", truncated: false },
    { kind: "reasoning", ts: 1050, text: "Normal reasoning", truncated: false },
    { ...tool, name: "bash", input: "echo hello", output: "Plain output" },
  ];
  client.setQueryData(["transcript", "typography"], { sessions: [{ ...session, entries }] });
  setHttpClient(createApiClient("http://transcript.test", async () => Response.json({ forms: [] })));
  try {
    await act(async () => root.render(
      <QueryClientProvider client={client}><TranscriptPanel questId="typography" running activeSessionId="s1" /></QueryClientProvider>,
    ));
    const frame = container.querySelector("ol[aria-label='Log turn order']")?.parentElement;
    expect(frame?.classList.contains("font-sans")).toBe(true);
    expect(frame?.classList.contains("text-sm")).toBe(true);
    expect(frame?.classList.contains("[&_.markdown-arise]:text-[length:inherit]")).toBe(true);
    expect(frame?.classList.contains("[&_[data-log-format=text]]:font-sans")).toBe(true);
    expect(frame?.classList.contains("[&_[data-log-format=text]]:text-[length:inherit]")).toBe(true);
    expect(frame?.classList.contains("[&_[data-log-format=text]>code]:font-[inherit]")).toBe(true);
    expect(container.querySelector(".markdown-arise")?.textContent).toContain("Normal prose");
    expect(container.querySelector("[data-find-document='1:text']")?.classList.contains("font-[inherit]")).toBe(true);
    expect(container.querySelector("[data-log-format='text']")?.textContent).toBe("Plain output");
    expect(container.querySelector("[data-log-format='shell']")?.classList.contains("font-mono")).toBe(true);
    expect(container.querySelector("[data-log-format='shell'] code")?.className).toBe("language-bash");
    expect(container.querySelector(".markdown-arise code")?.textContent).toBe("inline code");
    expect(container.querySelector("[data-log-turn='1'] > details > summary")?.classList.contains("font-mono")).toBe(false);
  } finally {
    await act(async () => root.unmount());
    client.clear();
  }
});

test("live log turns order a reused session after review and only the latest turn runs", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const sessions: TranscriptSession[] = [
    { ...session, sessionId: "s1-long-session-identifier", title: "builder: Work", entries: [
      { kind: "prompt", ts: 1000, text: "Build", truncated: false },
      { ...tool, input: "old" },
      { kind: "prompt", ts: 3000, text: "Repair", truncated: false },
      { ...tool, ts: 3100 },
      { kind: "prompt", ts: 3200, text: "Shell finished", truncated: false },
    ] },
    { ...session, sessionId: "s2", agent: "reviewer", created: 2000, entries: [{ kind: "prompt", ts: 2000, text: "Review", truncated: false }] },
  ];
  client.setQueryData(["transcript", "q"], { sessions });
  setHttpClient(createApiClient("http://transcript.test", async () => Response.json({ forms: [] })));
  const render = (running: boolean) => <QueryClientProvider client={client}><TranscriptPanel questId="q" running={running} activeSessionId="s1-long-session-identifier" /></QueryClientProvider>;
  try {
    await act(async () => root.render(render(true)));
    const turns = [...container.querySelectorAll("[data-log-turn]")];
    expect(turns).toHaveLength(3);
    expect(container.querySelector("ol[aria-label='Log turn order']")?.classList.contains("divide-y")).toBe(true);
    expect(turns.every((turn) => !turn.querySelector("details")?.className.includes("border-t"))).toBe(true);
    expect(turns.map((turn) => turn.querySelector("summary")?.textContent)).toEqual([
      expect.stringContaining("#1"), expect.stringContaining("#2"), expect.stringContaining("#3"),
    ]);
    expect(turns.map((turn) => turn.getAttribute("data-log-session"))).toEqual(["s1-long-session-identifier", "s2", "s1-long-session-identifier"]);
    const summary = turns[2]?.querySelector("summary");
    expect(summary?.textContent?.match(/builder/g)).toHaveLength(1);
    expect(summary?.textContent).toContain(`builder · Work · s1-long-… · Session 1 · Turns 2–3 · ${formatDateTime(3000)}`);
    expect(summary?.getAttribute("title")).toContain("s1-long-session-identifier");
    expect(turns[2]?.textContent?.match(/Session 1/g)).toHaveLength(1);
    expect(turns[2]?.textContent).not.toContain("s1-long-session-identifier");
    expect(turns.map((turn) => turn.querySelector("details")?.open)).toEqual([false, false, true]);
    expect(container.querySelectorAll("[data-log-running]")).toHaveLength(1);
    expect(container.textContent).not.toContain("$12");
    await act(async () => root.render(render(false)));
    expect(container.querySelectorAll("[data-log-running]")).toHaveLength(0);
    expect(turns.map((turn) => turn.querySelector("details")?.open)).toEqual([false, false, true]);
    expect(container.textContent).not.toContain("Review");
  } finally {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  }
});

test("new turns from polling expand automatically and running older tools remain reachable", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const first: TranscriptSession = { ...session, entries: [{ kind: "prompt", ts: 1000, text: "Start", truncated: false }] };
  client.setQueryData(["transcript", "poll"], { sessions: [first] });
  setHttpClient(createApiClient("http://transcript.test", async () => Response.json({ forms: [] })));
  try {
    await act(async () => root.render(
      <QueryClientProvider client={client}><TranscriptPanel questId="poll" running activeSessionId="s1" /></QueryClientProvider>,
    ));
    const earlier = container.querySelector("[data-log-turn='1'] details");
    expect(earlier?.getAttribute("aria-busy")).toBe("true");
    const next: TranscriptSession = { ...first, entries: [
      ...first.entries,
      { kind: "prompt", ts: 3000, text: "Continue", truncated: false },
      { ...tool, ts: 3100 },
      ...[3200, 3300, 3400].map((ts): TranscriptEntry => ({ kind: "text", ts, text: "Live update", truncated: false })),
    ] };
    await act(async () => {
      client.setQueryData(["transcript", "poll"], { sessions: [next, reviewer] });
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    expect(earlier?.getAttribute("aria-busy")).toBeNull();
    expect(container.querySelector("[data-log-turn='1'] details")?.getAttribute("open")).toBeNull();
    expect(container.querySelector("[data-log-turn='2'] details")?.getAttribute("open")).toBeNull();
    const current = container.querySelector("[data-log-turn='3']");
    expect(current?.querySelector("details")?.getAttribute("open")).not.toBeNull();
    expect(current?.querySelector<HTMLDetailsElement>("[data-transcript-entry='1'] details[aria-busy='true']")?.open).toBe(true);
    expect(current?.querySelector("button")?.textContent).toBe("Show more logs (1)");
    expect(current?.querySelector("[data-transcript-entry='0']")).toBeNull();
    await act(async () => current?.querySelector("button")?.click());
    expect(current?.querySelector("[data-transcript-entry='0']")).not.toBeNull();
    expect(current?.querySelector("button")).toBeNull();
    expect(container.querySelectorAll("[data-log-running]")).toHaveLength(1);
  } finally {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  }
});

test("rows and turns the user opened stay open while new live logs arrive", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const first: TranscriptSession = { ...session, entries: [
    { kind: "prompt", ts: 1000, text: "Start", truncated: false },
    { ...tool, ts: 1100, status: "completed", input: "inspect", output: "done" },
  ] };
  client.setQueryData(["transcript", "keep"], { sessions: [first] });
  setHttpClient(createApiClient("http://transcript.test", async () => Response.json({ forms: [] })));
  try {
    await act(async () => root.render(
      <QueryClientProvider client={client}><TranscriptPanel questId="keep" running activeSessionId="s1" /></QueryClientProvider>,
    ));
    const opened = container.querySelector<HTMLDetailsElement>("[data-log-turn='1'] [data-transcript-entry='1'] details");
    expect(opened?.open).toBe(false);
    await act(async () => opened?.querySelector("summary")?.click());
    expect(opened?.open).toBe(true);
    const next: TranscriptSession = { ...first, entries: [
      ...first.entries,
      ...[1200, 1300, 1400].map((ts): TranscriptEntry => ({ kind: "text", ts, text: "Live update", truncated: false })),
      { kind: "prompt", ts: 3000, text: "Continue", truncated: false },
      { ...tool, ts: 3100 },
    ] };
    await act(async () => {
      client.setQueryData(["transcript", "keep"], { sessions: [next, reviewer] });
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    expect(container.querySelector("[data-log-turn='1'] details")?.getAttribute("open")).not.toBeNull();
    const kept = container.querySelector<HTMLDetailsElement>("[data-log-turn='1'] [data-transcript-entry='1'] details");
    expect(kept?.open).toBe(true);
    expect(kept?.textContent).toContain("done");
    expect(container.querySelector("[data-log-turn='2'] details")?.getAttribute("open")).toBeNull();
    expect(container.querySelector("[data-log-turn='3'] details")?.getAttribute("open")).not.toBeNull();
  } finally {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  }
});

test("an already completed quest opens only its latest log and keeps the reader's choice", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const first: TranscriptSession = { ...session, entries: [{ kind: "text", ts: 1100, text: "Built", truncated: false }] };
  const review = (texts: string[]): TranscriptSession => ({ ...reviewer, entries: [...reviewer.entries, ...texts.map((text, index): TranscriptEntry => ({ kind: "text", ts: 2100 + index, text, truncated: false }))] });
  const update = (sessions: TranscriptSession[]) => act(async () => {
    client.setQueryData(["transcript", "done"], { sessions });
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
  client.setQueryData(["transcript", "done"], { sessions: [first] });
  setHttpClient(createApiClient("http://transcript.test", async () => Response.json({ forms: [] })));
  const turns = () => [...container.querySelectorAll<HTMLDetailsElement>("[data-log-turn] > details")].map((details) => details.open);
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><TranscriptPanel questId="done" running={false} /></QueryClientProvider>));
    expect(turns()).toEqual([true]);
    expect(container.querySelector("[data-transcript-entry]")?.textContent).toContain("Built");
    await update([first, review(["Approved"])]);
    expect(turns()).toEqual([false, true]);
    await act(async () => container.querySelector<HTMLElement>("[data-log-turn='1'] > details > summary")?.click());
    await act(async () => container.querySelector<HTMLElement>("[data-log-turn='2'] > details > summary")?.click());
    expect(turns()).toEqual([true, false]);
    await update([first, review(["Approved", "Merged"])]);
    expect(turns()).toEqual([true, false]);
  } finally {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  }
});
