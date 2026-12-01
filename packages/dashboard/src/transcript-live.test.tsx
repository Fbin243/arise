import { afterAll, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createApiClient } from "@arise/client";
import { TranscriptPanel, TranscriptSessionView } from "./TranscriptPanel";
import { setHttpClient, type TranscriptEntry, type TranscriptSession } from "./api";
import { createTranscriptViewport } from "./transcript-viewport";
import { useTranscriptViewport } from "./use-transcript-viewport";
import { PageFindContext } from "./page-find-state";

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

test("live transcript scrolling preserves an unpinned reader and offers an explicit return to latest", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  let height = 1000;
  const initial: TranscriptSession = { ...session, entries: [tool] };
  client.setQueryData(["transcript", "scroll"], { sessions: [initial] });
  setHttpClient(createApiClient("http://transcript.test", async () => Response.json({ forms: [] })));
  try {
    await act(async () => root.render(
      <QueryClientProvider client={client}><TranscriptPanel questId="scroll" running activeSessionId="s1" /></QueryClientProvider>,
    ));
    const viewport = container.querySelector<HTMLElement>("[data-transcript-viewport]");
    expect(viewport).not.toBeNull();
    if (!viewport) throw new Error("Transcript viewport missing");
    Object.defineProperties(viewport, {
      scrollHeight: { configurable: true, get: () => height },
      clientHeight: { configurable: true, value: 200 },
    });
    viewport.scrollTop = 300;
    const event = document.createEvent("Event");
    event.initEvent("scroll", false, false);
    await act(async () => viewport.dispatchEvent(event));
    const latest = [...container.querySelectorAll("button")].find((button) => button.textContent === "Jump to latest");
    expect(latest).toBeDefined();
    height = 1400;
    await act(async () => {
      client.setQueryData(["transcript", "scroll"], { sessions: [{ ...initial, entries: [tool, { kind: "text", ts: 1200, text: "Update", truncated: false }] }] });
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    expect(viewport.scrollTop).toBe(300);
    await act(async () => latest?.click());
    expect(viewport.scrollTop).toBe(1200);
    expect(container.textContent).not.toContain("Jump to latest");
  } finally {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  }
});

test("transcript anchoring measures only the visible anchor and yields to search", () => {
  const viewport = document.createElement("div");
  const anchor = document.createElement("div");
  anchor.setAttribute("data-transcript-anchor", "");
  viewport.append(anchor);
  let offset = 20;
  let measured = 0;
  const rect = (top: number): DOMRect => ({
    x: 0, y: top, left: 0, right: 100, top, bottom: top + 200, width: 100, height: 200, toJSON: () => ({}),
  });
  viewport.getBoundingClientRect = () => rect(0);
  anchor.getBoundingClientRect = () => { measured += 1; return rect(offset); };
  const original = Object.getOwnPropertyDescriptor(document, "elementFromPoint");
  Object.defineProperty(document, "elementFromPoint", { configurable: true, value: () => anchor });
  Object.defineProperties(viewport, { scrollHeight: { value: 2000 }, clientHeight: { value: 200 } });
  const following: boolean[] = [];
  const scroll = createTranscriptViewport(viewport, (value) => following.push(value));
  try {
    scroll.latest();
    expect(viewport.scrollTop).toBe(1800);
    viewport.scrollTop = 400;
    scroll.read(false);
    offset = 120;
    const previous = measured;
    scroll.update(false);
    expect(viewport.scrollTop).toBe(500);
    expect(measured - previous).toBe(2);
    offset = 220;
    scroll.update(true);
    expect(viewport.scrollTop).toBe(500);
    anchor.remove();
    viewport.scrollTop = 600;
    scroll.read(true);
    scroll.update(false);
    expect(viewport.scrollTop).toBe(600);
    scroll.latest();
    expect(viewport.scrollTop).toBe(1800);
    expect(following).toEqual([false, true]);
  } finally {
    if (original) Object.defineProperty(document, "elementFromPoint", original);
    else Reflect.deleteProperty(document, "elementFromPoint");
  }
});

function ViewportFixture({ revision }: { revision: number }) {
  const scroll = useTranscriptViewport(revision);
  return <div ref={scroll.viewport} data-viewport=""><div ref={scroll.content}>{revision}</div></div>;
}

test("resize following is coalesced, suspended during find and disconnected on unmount", async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "ResizeObserver");
  let callback: (() => void) | undefined;
  let disconnected = 0;
  let observed = 0;
  class Observer {
    constructor(changed: () => void) { callback = changed; }
    observe() { observed += 1; }
    disconnect() { disconnected += 1; }
  }
  Object.defineProperty(globalThis, "ResizeObserver", { configurable: true, value: Observer });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const render = (query: string) => <PageFindContext value={query}><ViewportFixture revision={1} /></PageFindContext>;
  try {
    await act(async () => root.render(render("")));
    const viewport = container.querySelector<HTMLElement>("[data-viewport]");
    if (!viewport) throw new Error("Viewport missing");
    let height = 1000;
    let writes = 0;
    let top = 0;
    Object.defineProperties(viewport, {
      scrollTop: { get: () => top, set: (value: number) => { writes += 1; top = value; } },
      scrollHeight: { get: () => height },
      clientHeight: { value: 200 },
    });
    await act(async () => {
      callback?.();
      callback?.();
      await new Promise((resolve) => window.requestAnimationFrame(resolve));
    });
    expect(observed).toBe(2);
    expect(writes).toBe(1);
    expect(top).toBe(800);
    await act(async () => root.render(render("needle")));
    height = 2000;
    await act(async () => {
      callback?.();
      await new Promise((resolve) => window.requestAnimationFrame(resolve));
    });
    expect(top).toBe(800);
    await act(async () => root.render(render("")));
    expect(top).toBe(800);
    callback?.();
    await act(async () => root.unmount());
    await new Promise((resolve) => window.requestAnimationFrame(resolve));
    expect(disconnected).toBe(1);
    expect(writes).toBe(2);
  } finally {
    await act(async () => root.unmount());
    container.remove();
    if (original) Object.defineProperty(globalThis, "ResizeObserver", original);
    else Reflect.deleteProperty(globalThis, "ResizeObserver");
  }
});

function geometry(top: number, bottom: number, left = 0): DOMRect {
  return { x: left, y: top, top, bottom, left, right: 800, width: 800 - left, height: bottom - top, toJSON: () => ({}) };
}

test("an indented visible entry stays anchored when earlier content in its active turn grows", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const entries: TranscriptEntry[] = [tool, ...Array.from({ length: 9999 }, (_, index): TranscriptEntry => ({
    kind: "text", ts: 1200 + index, text: `Loaded entry ${index}`, truncated: false,
  }))];
  client.setQueryData(["transcript", "nested-scroll"], { sessions: [{ ...session, entries }] });
  setHttpClient(createApiClient("http://transcript.test", async () => Response.json({ forms: [] })));
  const original = Object.getOwnPropertyDescriptor(document, "elementFromPoint");
  try {
    await act(async () => root.render(
      <QueryClientProvider client={client}><TranscriptPanel questId="nested-scroll" running activeSessionId="s1" /></QueryClientProvider>,
    ));
    const viewport = container.querySelector<HTMLElement>("[data-transcript-viewport]");
    const target = container.querySelector("[data-find-document='9998:text']")?.closest<HTMLElement>("[data-transcript-anchor]");
    const turn = container.querySelector<HTMLElement>("[data-log-turn]");
    if (!viewport || !target || !turn) throw new Error("Nested transcript fixture missing");
    expect(entries).toHaveLength(10000);
    expect(viewport.querySelectorAll("[data-transcript-anchor]").length).toBeLessThanOrEqual(30);
    Object.defineProperties(viewport, { scrollHeight: { value: 2000 }, clientHeight: { value: 200 } });
    viewport.scrollTop = 400;
    let growth = 0;
    const delta = () => viewport.scrollTop - 400;
    viewport.getBoundingClientRect = () => geometry(0, 200);
    let node: Element = target;
    while (node !== viewport) {
      const parent = node.parentElement;
      if (!parent) throw new Error("Entry is outside viewport");
      let before = true;
      for (const child of parent.children) {
        if (child === node) { before = false; continue; }
        const previous = before;
        child.getBoundingClientRect = () => previous
          ? geometry(-200 + growth - delta(), -20 + growth - delta())
          : geometry(2000 - delta(), 2200 - delta());
      }
      node.getBoundingClientRect = () => geometry(-300 - delta(), 3000 + growth - delta(), 48);
      node = parent;
    }
    target.getBoundingClientRect = () => geometry(-10 + growth - delta(), 90 + growth - delta(), 48);
    Object.defineProperty(document, "elementFromPoint", {
      configurable: true, value: (x: number) => x < target.getBoundingClientRect().left ? turn : target,
    });
    const scroll = createTranscriptViewport(viewport, () => undefined);
    scroll.read(false);
    growth = 100;
    scroll.update(false);
    expect(viewport.scrollTop).toBe(500);
    expect(target.getBoundingClientRect().top).toBe(-10);
  } finally {
    if (original) Object.defineProperty(document, "elementFromPoint", original);
    else Reflect.deleteProperty(document, "elementFromPoint");
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  }
});
