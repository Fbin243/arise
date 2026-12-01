import { afterAll, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createApiClient } from "@arise/client";
import { TranscriptPanel, TranscriptSessionView } from "./TranscriptPanel";
import { setHttpClient, type TranscriptEntry, type TranscriptSession } from "./api";

const window = new Window({ url: "http://transcript.test" });
const originals = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  window, document: window.document, HTMLElement: window.HTMLElement, ResizeObserver: window.ResizeObserver, IS_REACT_ACT_ENVIRONMENT: true,
})) {
  originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}
const { createRoot } = await import("react-dom/client");

const session: TranscriptSession = { sessionId: "s1", agent: "builder", title: "Work", created: 1000, cost: 12.345, entries: [] };
const tool: TranscriptEntry = {
  kind: "tool", ts: 1100, name: "task", summary: "Inspect changes", input: "", output: "", status: "running", truncated: false,
};

test("a paused anchor survives migration into bounded earlier history and turn completion", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const entries: TranscriptEntry[] = Array.from({ length: 10000 }, (_, index) => ({
    kind: "text", ts: index + 1000, text: `entry-${index}`, truncated: false,
  }));
  try {
    await act(async () => root.render(<TranscriptSessionView session={{ ...session, entries }} active anchor="s1:9997" />));
    expect(container.querySelector('[data-log-anchor="s1:9997"]')).not.toBeNull();
    const appended: TranscriptEntry[] = [...entries, { kind: "text", ts: 20000, text: "new output", truncated: false }];
    await act(async () => root.render(<TranscriptSessionView session={{ ...session, entries: appended }} anchor="s1:9997" />));
    expect(container.querySelector("details")?.open).toBe(true);
    expect(container.querySelector('[data-log-anchor="s1:9997"]')).not.toBeNull();
    expect(container.querySelectorAll("[data-log-anchor]").length).toBeLessThanOrEqual(29);
    expect(container.textContent).toContain("new output");
  } finally {
    await act(async () => root.unmount());
  }
});

afterAll(async () => {
  for (const [key, descriptor] of originals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  await window.happyDOM.close();
});

test("live sessions and tools open with running effects and replace missing input and output", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<TranscriptSessionView session={{ ...session, entries: [tool] }} active />));
    expect(container.querySelector("details")?.open).toBe(true);
    const details = container.querySelector<HTMLDetailsElement>("details details");
    expect(details?.open).toBe(true);
    expect(container.querySelectorAll("[data-log-running]")).toHaveLength(1);
    expect(container.querySelector("[data-log-running] .sys-loader [data-rune='outer']") !== null).toBe(true);
    expect(details?.querySelector(".sys-loader")).toBeNull();
    expect(details?.parentElement?.classList.contains("grid-cols-1")).toBe(true);
    expect(details?.parentElement?.classList.contains("md:grid-cols-[auto_minmax(0,1fr)]")).toBe(true);
    expect(container.textContent?.match(/Processing \.\.\./g)).toHaveLength(2);
    expect(container.textContent).not.toContain("$");
    await act(async () => root.render(<TranscriptSessionView session={{ ...session, entries: [{ ...tool, input: "Inspect", output: "Done", status: "completed" }] }} />));
    expect(container.querySelectorAll("[data-log-running]")).toHaveLength(0);
    expect(container.querySelector("details")?.open).toBe(false);
    expect(details?.isConnected).toBe(false);
    expect(container.textContent).not.toContain("Processing ...");
    await act(async () => container.querySelector("summary")?.click());
    await act(async () => container.querySelector<HTMLElement>("details details summary")?.click());
    expect(container.textContent).toContain("Done");
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

test("empty sessions show Processing while live and historical unfinished tools do not animate", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => root.render(<TranscriptSessionView session={session} active />));
    expect(container.textContent).toContain("Processing ...");
    await act(async () => root.render(<TranscriptSessionView session={{ ...session, entries: [{ ...tool, input: " \n", output: "\t" }] }} />));
    expect(container.querySelectorAll("[data-log-running]")).toHaveLength(0);
    expect(container.querySelector("details details")).toBeNull();
    await act(async () => container.querySelector("summary")?.click());
    expect(container.querySelector<HTMLDetailsElement>("details details")?.open).toBe(false);
    await act(async () => container.querySelector<HTMLElement>("details details summary")?.click());
    expect(container.textContent?.match(/Processing \.\.\./g)).toHaveLength(2);
    await act(async () => root.render(<TranscriptSessionView session={session} />));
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
    { ...session, entries: [
      { kind: "prompt", ts: 1000, text: "Build", truncated: false },
      { ...tool, input: "old" },
      { kind: "prompt", ts: 3000, text: "Repair", truncated: false },
      { ...tool, ts: 3100 },
    ] },
    { ...session, sessionId: "s2", agent: "reviewer", created: 2000, entries: [{ kind: "prompt", ts: 2000, text: "Review", truncated: false }] },
  ];
  client.setQueryData(["transcript", "q"], { sessions });
  setHttpClient(createApiClient("http://transcript.test", async () => Response.json({ forms: [] })));
  const render = (running: boolean) => <QueryClientProvider client={client}><TranscriptPanel questId="q" running={running} activeSessionId="s1" /></QueryClientProvider>;
  try {
    await act(async () => root.render(render(true)));
    const turns = [...container.querySelectorAll("[data-log-turn]")];
    expect(turns).toHaveLength(3);
    expect(container.querySelector("ol[aria-label='Log turn order']")?.classList.contains("divide-y")).toBe(true);
    expect(turns.every((turn) => !turn.querySelector("details")?.className.includes("border-t"))).toBe(true);
    expect(turns.map((turn) => turn.querySelector("summary")?.textContent)).toEqual([
      expect.stringContaining("#1"), expect.stringContaining("#2"), expect.stringContaining("#3"),
    ]);
    expect(turns.map((turn) => turn.getAttribute("data-log-session"))).toEqual(["s1", "s2", "s1"]);
    expect(turns[2]?.textContent).toContain("Continued session 1");
    expect(turns.map((turn) => turn.querySelector("details")?.open)).toEqual([false, false, true]);
    expect(container.querySelectorAll("[data-log-running]")).toHaveLength(1);
    expect(container.textContent).not.toContain("$12");
    await act(async () => root.render(render(false)));
    expect(container.querySelectorAll("[data-log-running]")).toHaveLength(0);
    expect(turns[2]?.querySelector("details")?.open).toBe(false);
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
    const history = [...(current?.querySelectorAll("details") ?? [])].find((details) => details.querySelector(":scope > summary")?.textContent === "Earlier logs (2)");
    expect(history?.open).toBe(true);
    expect(history?.querySelector<HTMLDetailsElement>("details[aria-busy='true']")?.open).toBe(true);
    expect(container.querySelectorAll("[data-log-running]")).toHaveLength(1);
  } finally {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  }
});
