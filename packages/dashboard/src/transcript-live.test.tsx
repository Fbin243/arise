import { afterAll, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createApiClient } from "@arise/client";
import { TranscriptPanel, TranscriptSessionView } from "./TranscriptPanel";
import { setHttpClient, type TranscriptEntry, type TranscriptSession } from "./api";
import { formatDateTime, formatTime } from "./time";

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

test("reasoning stays one short line without disclosure and is not colored by neighboring errors", async () => {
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
    expect(badge?.textContent).toBe("reasoning");
    expect(badge?.classList.contains("text-muted")).toBe(true);
    expect(row?.querySelector("pre")).toBeNull();
    expect(row?.querySelector("summary")).toBeNull();
    expect(row?.querySelector("button")).toBeNull();
    const body = row?.querySelector("[data-find-document='1:text']");
    expect(body?.classList.contains("text-bad")).toBe(false);
    expect(body?.textContent).not.toContain("error considered");
    expect(row?.textContent).toContain("truncated");
    expect(body?.textContent).toBe("a");
    expect(body?.getAttribute("title")).toBe(thought);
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

test("the live tool keeps the shared running rune on its summary line and never toggles itself", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const render = (entry: TranscriptEntry) => act(async () => root.render(<TranscriptSessionView session={{ ...session, entries: [entry] }} active />));
  try {
    await render({ ...tool, summary: "" });
    expect(container.querySelector("details")?.open).toBe(true);
    const details = container.querySelector<HTMLDetailsElement>("details details");
    expect(details?.open).toBe(false);
    expect(details?.getAttribute("aria-busy")).toBe("true");
    expect(container.querySelectorAll("[data-log-running]")).toHaveLength(1);
    expect(container.querySelector("[data-log-running] .sys-loader [data-rune='outer']") !== null).toBe(true);
    expect(details?.querySelectorAll("summary .sys-loader")).toHaveLength(1);
    expect(details?.parentElement?.classList.contains("grid-cols-[4.75rem_minmax(0,1fr)]")).toBe(true);
    const summary = details?.querySelector("summary");
    await act(async () => summary?.click());
    expect(details?.open).toBe(true);
    const status = summary?.querySelector("span[role='status'][aria-label='Running']");
    expect(status?.querySelectorAll("svg [data-rune]")).toHaveLength(3);
    expect(status?.querySelector(".typing-indicator")).toBeNull();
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
    expect(details?.open).toBe(true);
    expect(details?.textContent).toContain("Input");
    expect(details?.textContent).toContain("Output");
    expect(details?.querySelector("[data-find-document='0:input']")?.textContent).toBe(" Inspect\n");
    expect(details?.querySelector("[data-find-document='0:output']")?.textContent).toBe(" Done ");
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

test("empty live session bodies show the shared rune while historical sessions keep static labels", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => root.render(<TranscriptSessionView session={session} active />));
    expect(container.querySelectorAll("details > div > span[role='status'][aria-label='Running'] [data-rune]")).toHaveLength(3);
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
    expect(turns.every((turn) => !turn.querySelector("details")?.classList.contains("border-t"))).toBe(true);
    expect(turns.map((turn) => turn.querySelector("[data-turn-trigger]")?.getAttribute("data-turn-trigger"))).toEqual(["step", "step", "prompt"]);
    expect(turns.map((turn) => turn.querySelector("summary")?.textContent)).toEqual([
      expect.stringContaining("#1"), expect.stringContaining("#2"), expect.stringContaining("#3"),
    ]);
    expect(turns.map((turn) => turn.getAttribute("data-log-session"))).toEqual(["s1-long-session-identifier", "s2", "s1-long-session-identifier"]);
    const summary = turns[2]?.querySelector("summary");
    expect(summary?.textContent?.match(/builder/g)).toHaveLength(1);
    expect(summary?.textContent).toContain("builder · Work");
    expect(summary?.textContent).toContain("1 tools · 2 entries");
    expect(summary?.textContent).toContain(formatTime(3000));
    expect(summary?.getAttribute("title")).toBe(`builder · Work · s1-long-session-identifier · Session 1 · Turn 2 · ${formatDateTime(3000)}`);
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

test("new turns from polling expand automatically without hiding recent rows", async () => {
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
      { kind: "prompt", ts: 2000, text: "Continue", truncated: false },
      { ...tool, ts: 2100 },
      ...[2200, 2300, 2400].map((ts): TranscriptEntry => ({ kind: "text", ts, text: "Live update", truncated: false })),
    ] };
    await act(async () => {
      client.setQueryData(["transcript", "poll"], { sessions: [next] });
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    expect(earlier?.getAttribute("aria-busy")).toBeNull();
    expect(container.querySelector("[data-log-turn='1'] details")?.getAttribute("open")).toBeNull();
    const current = container.querySelector("[data-log-turn='2']");
    expect(current?.querySelector("details")?.getAttribute("open")).not.toBeNull();
    expect(current?.querySelector<HTMLDetailsElement>("[data-transcript-entry='1'] details[aria-busy='true']")?.open).toBe(false);
    expect(current?.querySelectorAll("[data-transcript-entry]")).toHaveLength(5);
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
      { kind: "prompt", ts: 2000, text: "Continue", truncated: false },
      { ...tool, ts: 2100 },
    ] };
    await act(async () => {
      client.setQueryData(["transcript", "keep"], { sessions: [next] });
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    expect(container.querySelector("[data-log-turn='1'] details")?.getAttribute("open")).not.toBeNull();
    const kept = container.querySelector<HTMLDetailsElement>("[data-log-turn='1'] [data-transcript-entry='1'] details");
    expect(kept?.open).toBe(true);
    expect(kept?.textContent).toContain("done");
    expect(container.querySelector("[data-log-turn='2'] details")?.getAttribute("open")).not.toBeNull();
  } finally {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  }
});

test("a background job shows as a live chip on its launch and wakes the next turn instead of a prompt", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const launch: TranscriptEntry = { ...tool, name: "shell", summary: "go build", status: "completed", output: "Command moved to the background (shell ID: sh_24ebb0c78001KotdWE2vrAAMgZ).\nPID: 1" };
  const first: TranscriptSession = { ...session, entries: [{ kind: "prompt", ts: 1000, text: "Test", truncated: false }, launch] };
  const result = "<background-result kind=\"shell\" id=\"sh_24ebb0c78001KotdWE2vrAAMgZ\" state=\"completed\" command=\"cd \"$RUN\" && go build\">\n(no output)\n\nExit code: 2\n</background-result>";
  client.setQueryData(["transcript", "bg"], { sessions: [first] });
  setHttpClient(createApiClient("http://transcript.test", async () => Response.json({ forms: [] })));
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><TranscriptPanel questId="bg" running activeSessionId="s1" /></QueryClientProvider>));
    const chip = () => container.querySelector("[data-transcript-entry='1'] [data-background-job]");
    expect(chip()?.textContent).toBe("bg sh_24ebb0c…·running");
    expect(chip()?.getAttribute("title")).toBe("sh_24ebb0c78001KotdWE2vrAAMgZ");
    expect(container.textContent).toContain("1 background running");
    await act(async () => {
      client.setQueryData(["transcript", "bg"], { sessions: [{ ...first, entries: [...first.entries, { kind: "prompt", ts: 2000, text: result, truncated: false }, { kind: "text", ts: 2100, text: "Build failed", truncated: false }] }] });
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    expect(chip()).toBeNull();
    await act(async () => container.querySelector<HTMLElement>("[data-log-turn='1'] summary")?.click());
    expect(chip()?.textContent).toBe("bg sh_24ebb0c…·exit 2");
    expect(chip()?.classList.contains("text-bad")).toBe(true);
    expect(container.textContent).not.toContain("background running");
    const woken = container.querySelector("[data-log-turn='2']");
    expect(woken?.querySelector("[data-turn-trigger]")?.getAttribute("data-turn-trigger")).toBe("background");
    expect(woken?.querySelector("[data-turn-trigger]")?.getAttribute("title")).toBe("Woken by a finished background job");
    expect(woken?.querySelector("summary [data-background-job]")?.textContent).toBe("↻ sh_24ebb0c…·exit 2");
    const row = woken?.querySelector<HTMLDetailsElement>("[data-transcript-entry='0'] details");
    expect(row?.querySelector("summary span")?.textContent).toBe("job done");
    expect(row?.textContent).not.toContain("<background-result");
    expect(row?.querySelector("pre")).toBeNull();
    await act(async () => row?.querySelector("summary")?.click());
    expect(row?.querySelector("[data-find-document='0:command']")?.textContent).toBe("cd \"$RUN\" && go build");
    expect(row?.querySelector("[data-find-document='0:text']")?.textContent).toBe("(no output)\n\nExit code: 2");
    expect(woken?.querySelectorAll(".text-prompt")).toHaveLength(0);
  } finally {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  }
});

test("following appends add rows below without unmounting visible rows until the window is full", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const lines = (count: number): TranscriptEntry[] => Array.from({ length: count }, (_, index) => ({ kind: "text", ts: 1000 + index, text: `Line ${index}`, truncated: false }));
  const render = (count: number) => act(async () => root.render(<TranscriptSessionView session={{ ...session, entries: lines(count) }} turn={{ id: "s1:0", trigger: { kind: "step" }, session, sessionNumber: 1, turnNumber: 1, started: 1000, entries: lines(count), order: 1 }} active />));
  try {
    await render(30);
    const first = container.querySelector("[data-transcript-entry='5']");
    expect(container.querySelectorAll("[data-transcript-entry]")).toHaveLength(25);
    for (const count of [31, 40, 55]) {
      await render(count);
      expect(container.querySelector("[data-transcript-entry='5']") === first).toBe(true);
      expect(container.querySelectorAll("[data-transcript-entry]")).toHaveLength(count - 5);
    }
    await render(56);
    expect(container.querySelector("[data-transcript-entry='5']")).toBeNull();
    expect(container.querySelectorAll("[data-transcript-entry]")).toHaveLength(25);
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

test("a turn that first appears while the reader is paused shows its rows instead of hiding them all as newer", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const first: TranscriptSession = { ...session, entries: [{ kind: "prompt", ts: 1000, text: "Start", truncated: false }, { kind: "text", ts: 1100, text: "Working", truncated: false }] };
  client.setQueryData(["transcript", "paused"], { sessions: [first] });
  setHttpClient(createApiClient("http://transcript.test", async () => Response.json({ forms: [] })));
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><TranscriptPanel questId="paused" running activeSessionId="s1" /></QueryClientProvider>));
    await act(async () => container.querySelector<HTMLElement>("[data-log-turn='1'] summary")?.click());
    await act(async () => container.querySelector<HTMLElement>("[data-log-turn='1'] summary")?.click());
    const next = [...first.entries, { kind: "prompt", ts: 2000, text: "Continue", truncated: false }, ...[2100, 2200].map((ts): TranscriptEntry => ({ kind: "text", ts, text: `Row ${ts}`, truncated: false }))];
    await act(async () => {
      client.setQueryData(["transcript", "paused"], { sessions: [{ ...first, entries: next }] });
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    const turn = container.querySelector("[data-log-turn='2']");
    expect(turn?.querySelectorAll("[data-transcript-entry]")).toHaveLength(3);
    expect(turn?.textContent).not.toContain("Newer logs");
    expect(turn?.textContent).toContain("Row 2200");
  } finally {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  }
});
