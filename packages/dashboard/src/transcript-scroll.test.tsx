import { afterAll, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createApiClient } from "@arise/client";
import { TranscriptPanel } from "./TranscriptPanel";
import { setHttpClient, type TranscriptEntry, type TranscriptSession } from "./api";
import { indexedMatches, PageFindSources, type FindSource } from "./page-find-index";
import type { PageMatch } from "./page-find";

const window = new Window({ url: "http://scroll.test" });
const frames = new Map<number, FrameRequestCallback>();
const resizes = new Set<ResizeObserverCallback>();
let sequence = 0;
const originals = new Map<string, PropertyDescriptor | undefined>();
class ResizeMock {
  constructor(private callback: ResizeObserverCallback) {}
  observe() { resizes.add(this.callback); }
  disconnect() { resizes.delete(this.callback); }
  unobserve() { resizes.delete(this.callback); }
}
for (const [key, value] of Object.entries({
  window, document: window.document, Node: window.Node, NodeFilter: window.NodeFilter, Text: window.Text,
  HTMLElement: window.HTMLElement, getComputedStyle: window.getComputedStyle.bind(window), IS_REACT_ACT_ENVIRONMENT: true,
})) {
  originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}
Object.defineProperties(window, {
  requestAnimationFrame: { value: (callback: FrameRequestCallback) => { frames.set(++sequence, callback); return sequence; } },
  cancelAnimationFrame: { value: (id: number) => frames.delete(id) },
  ResizeObserver: { value: ResizeMock },
});
const { createRoot } = await import("react-dom/client");
afterAll(async () => {
  for (const [key, descriptor] of originals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  await window.happyDOM.close();
});

async function frame() {
  await act(async () => {
    const pending = [...frames.values()];
    frames.clear();
    for (const callback of pending) callback(0);
  });
}

const text = (index: number): TranscriptEntry => ({ kind: "text", ts: 1000 + index, text: `Line ${index}`, truncated: false });
const mixedText = (index: number): TranscriptEntry => index % 2 === 0 ? text(index) : { kind: "reasoning", ts: 1000 + index, text: `Line ${index} reasoned`, truncated: false };
const session: TranscriptSession = { sessionId: "s", agent: "builder", title: "Stream", created: 1000, cost: 0, entries: [] };
const tool: TranscriptEntry = { kind: "tool", ts: 1000, name: "shell", summary: "Work", input: "", output: "Short output", status: "running", truncated: false };

function required<T extends HTMLElement>(host: HTMLElement, selector: string): T {
  const node = host.querySelector<T>(selector);
  if (!node) throw new Error(`Missing ${selector}`);
  return node;
}

function showMore(host: HTMLElement) {
  return [...host.querySelectorAll("button")].find((button) => button.textContent?.startsWith("Show more logs"));
}

function geometry(viewport: HTMLElement, height = 1000) {
  Object.defineProperties(viewport, {
    clientHeight: { get: () => 200, configurable: true },
    scrollHeight: { get: () => height, configurable: true },
  });
  viewport.getBoundingClientRect = () => new window.DOMRect(0, 100, 500, 200);
  return (next: number) => {
    height = next;
    for (const turn of viewport.querySelectorAll<HTMLElement>("[data-transcript-turn]")) {
      turn.getBoundingClientRect = () => new window.DOMRect(0, 100 - viewport.scrollTop, 500, height);
    }
    for (const callback of resizes) callback([], new ResizeMock(callback));
  };
}

async function mount(entries?: TranscriptEntry[], initiallyRunning = true) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const sources = new Set<FindSource>();
  if (entries) client.setQueryData(["transcript", "q"], { sessions: [{ ...session, entries }] });
  setHttpClient(createApiClient("http://scroll.test", async () => Response.json({ forms: [], sessions: [] })));
  const render = (questId = "q", running = initiallyRunning) => root.render(<QueryClientProvider client={client}><PageFindSources.Provider value={sources}><TranscriptPanel questId={questId} running={running} activeSessionId="s" /></PageFindSources.Provider></QueryClientProvider>);
  await act(async () => render());
  const viewport = container.querySelector<HTMLElement>("[aria-label='Transcript output']");
  if (!viewport) {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
    throw new Error("Missing transcript viewport");
  }
  const resize = geometry(viewport);
  const update = async (next: TranscriptEntry[], questId = "q") => {
    await act(async () => {
      client.setQueryData(["transcript", questId], { sessions: [{ ...session, entries: next }] });
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
  };
  return {
    container, viewport, render, update, resize, sources,
    scroll: async (top: number) => {
      await act(async () => {
        viewport.scrollTop = top;
        const event = document.createEvent("Event");
        event.initEvent("scroll", false, false);
        viewport.dispatchEvent(event);
      });
    },
    jump: () => [...container.querySelectorAll("button")].find((button) => button.textContent === "Jump to latest"),
    close: async () => {
      await act(async () => root.unmount());
      client.clear();
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
      container.remove();
    },
  };
}

test("transcript follows appends and growing output but preserves the visible entry after scrolling up", async () => {
  const entries = [tool, ...Array.from({ length: 9 }, (_, index) => text(index + 1))];
  const view = await mount(entries);
  try {
    view.resize(1000);
    await frame();
    expect(view.viewport.scrollTop).toBe(800);
    await view.update([...entries, text(10)]);
    view.resize(1200);
    await frame();
    expect(view.viewport.scrollTop).toBe(1000);
    await act(async () => required(view.container, "[data-transcript-entry='0'] summary").click());
    const grown = [{ ...tool, output: "Long output\n".repeat(50) }, ...entries.slice(1), text(10)];
    await view.update(grown);
    expect(view.container.querySelector("[data-find-document='0:output']")?.textContent).toContain("Long output");
    view.resize(1500);
    await frame();
    expect(view.viewport.scrollTop).toBe(1300);
    const anchor = required(view.container, "[data-transcript-entry='8']");
    let position = 310;
    anchor.getBoundingClientRect = () => new window.DOMRect(0, 100 + position - view.viewport.scrollTop, 500, 40);
    await view.scroll(300);
    await view.update([...grown, text(11), text(12)]);
    position += 60;
    view.resize(1600);
    await frame();
    expect(view.viewport.scrollTop).toBe(360);
    expect(anchor.getBoundingClientRect().top).toBe(110);
    expect(view.container.querySelector("[data-transcript-entry='8']")).toBe(anchor);
    expect(view.viewport.contains(view.jump() ?? view.viewport)).toBe(false);
    await act(async () => view.jump()?.click());
    await frame();
    expect(view.viewport.scrollTop).toBe(1400);
    expect(view.container.querySelector("[data-transcript-entry='12']")?.textContent).toContain("Line 12");
    expect(view.jump()).toBeUndefined();
  } finally {
    await view.close();
  }
});

test("5,000 appended lines keep a bounded DOM and follow again after manual and explicit returns", async () => {
  const entries = Array.from({ length: 5000 }, (_, index) => mixedText(index));
  const view = await mount([]);
  const rows = () => view.container.querySelectorAll<HTMLElement>("[data-transcript-entry]");
  const append = async (count: number) => {
    await view.update(entries.slice(0, count));
    view.resize(1000 + count);
    await frame();
    expect(rows().length).toBeLessThanOrEqual(50);
  };
  try {
    for (let count = 250; count <= 1000; count += 250) {
      await append(count);
      expect(view.viewport.scrollTop).toBe(800 + count);
      expect(rows()).toHaveLength(25);
    }
    await view.scroll(600);
    const anchor = required(view.container, "[data-transcript-entry='997']");
    expect(anchor.textContent).toContain("Line 997 reasoned");
    anchor.getBoundingClientRect = () => new window.DOMRect(0, 710 - view.viewport.scrollTop, 500, 40);
    await view.scroll(610);
    for (let count = 1250; count <= 3000; count += 250) {
      await append(count);
      expect(view.viewport.scrollTop).toBe(610);
      expect(view.container.querySelector("[data-transcript-entry='997']")).toBe(anchor);
    }
    await view.scroll(3775);
    expect(view.jump()).toBeDefined();
    await view.scroll(3776);
    await frame();
    expect(view.jump()).toBeUndefined();
    expect(view.viewport.scrollTop).toBe(3800);
    await append(3100);
    expect(view.viewport.scrollTop).toBe(3900);
    await view.scroll(500);
    for (let count = 3350; count <= 4850; count += 250) {
      await append(count);
      expect(view.viewport.scrollTop).toBe(500);
    }
    await act(async () => view.jump()?.click());
    await frame();
    expect(view.viewport.scrollTop).toBe(5650);
    await append(5000);
    expect(view.viewport.scrollTop).toBe(5800);
    expect(rows()).toHaveLength(25);
    expect(rows().item(rows().length - 1).dataset["transcriptEntry"]).toBe("4999");
    expect(rows().item(rows().length - 1).textContent).toContain("Line 4999 reasoned");
  } finally {
    await view.close();
  }
}, 60_000);

test("delayed layout updates coalesce, collapse cancels work, and quest changes reset following", async () => {
  const view = await mount();
  try {
    await view.update([text(0), text(1), text(2)]);
    view.resize(1200);
    view.resize(1300);
    expect(frames.size).toBe(1);
    await frame();
    expect(view.viewport.scrollTop).toBe(1100);
    await view.scroll(300);
    view.resize(1400);
    const outer = required<HTMLDetailsElement>(view.container, "details");
    await act(async () => {
      outer.open = false;
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
    expect(frames.size).toBe(0);
    expect(resizes.size).toBe(0);
    await act(async () => {
      outer.open = true;
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
    await frame();
    expect(view.viewport.scrollTop).toBe(300);
    expect(view.jump()).toBeDefined();
    await view.update([text(5)], "other");
    await act(async () => view.render("other"));
    const next = required(view.container, "[aria-label='Transcript output']");
    expect(next).not.toBe(view.viewport);
    geometry(next, 900);
    await frame();
    expect(next.scrollTop).toBe(700);
    expect(view.jump()).toBeUndefined();
  } finally {
    await view.close();
    expect(frames.size).toBe(0);
    expect(resizes.size).toBe(0);
  }
});

test("older logs prepend in batches and preserve the same row's offset, even when the button disappears", async () => {
  const view = await mount(Array.from({ length: 55 }, (_, index) => text(index)));
  try {
    await frame();
    const group = required(view.container, "[data-log-turn] > details[open]");
    const anchor = required(group, "[data-transcript-entry='52']");
    const rows = () => [...group.querySelectorAll("[data-transcript-entry]")];
    const button = () => showMore(group);
    const offset = () => anchor.getBoundingClientRect().top - view.viewport.getBoundingClientRect().top;
    anchor.getBoundingClientRect = () => new window.DOMRect(0, 470 + rows().indexOf(anchor) * 20 + (button() ? 24 : 0) - view.viewport.scrollTop, 500, 20);
    required(group, "summary").getBoundingClientRect = () => new window.DOMRect(0, 105, 500, 20);
    const initial = offset();
    expect(group.textContent).not.toContain("Earlier logs");
    expect(rows()).toHaveLength(25);
    for (const [hidden, mounted] of [[30, 50], [5, 55]]) {
      const more = button();
      expect(more?.textContent).toBe(`Show more logs (${hidden})`);
      expect(rows()[0]?.previousElementSibling === more).toBe(true);
      await act(async () => more?.click());
      await frame();
      expect(rows()).toHaveLength(mounted ?? 0);
      expect(rows().at(-3) === anchor).toBe(true);
      expect(offset()).toBe(initial);
      expect(view.jump()).toBeDefined();
    }
    expect(button()).toBeUndefined();
    await view.scroll(view.viewport.scrollHeight - view.viewport.clientHeight);
    expect(view.jump()).toBeDefined();
    await act(async () => view.jump()?.click());
    await frame();
    expect(view.jump()).toBeUndefined();
  } finally {
    await view.close();
  }
});

test("10,000 mixed grouped rows stay searchable without mounting hidden history", async () => {
  const entries = Array.from({ length: 10_000 }, (_, index) => mixedText(index));
  const view = await mount(entries);
  const search = (query: string) => new Promise<PageMatch[]>((resolve) => { indexedMatches(view.container, query, view.sources, resolve); });
  try {
    view.resize(1000);
    await frame();
    expect(view.container.querySelectorAll("[data-transcript-entry]")).toHaveLength(25);
    const more = showMore(view.container);
    expect(more?.textContent).toBe("Show more logs (9975)");
    await act(async () => more?.click());
    const first = required(view.container, "[data-transcript-entry='9950']");
    first.getBoundingClientRect = () => new window.DOMRect(0, 970 - view.viewport.scrollTop, 500, 20);
    await frame();
    expect(first.getBoundingClientRect().top).toBe(100);
    expect(view.jump()).toBeDefined();
    expect(view.container.querySelectorAll("[data-transcript-entry]")).toHaveLength(50);
    expect(await search("Line")).toHaveLength(10_000);
    expect(await search("reasoned")).toHaveLength(5000);
    const query = "35 reasoned";
    const matches = await search(query);
    expect(matches).toHaveLength(100);
    const match = matches.find((hit) => hit.identity === "35:text:5");
    expect(match?.reveal).toBeDefined();
    expect(match?.target).toBeUndefined();
    expect(match?.range).toBeNull();
    await act(async () => match?.reveal?.());
    expect(showMore(view.container)?.textContent).toBe("Show more logs (9925)");
    expect(view.container.querySelectorAll("[data-transcript-entry]")).toHaveLength(75);
    const anchor = required(view.container, "[data-transcript-entry='35']");
    const revealed = (await search(query)).find((hit) => hit.identity === match?.identity);
    expect(revealed?.target).toBe(required(anchor, "[data-find-document='35:text']"));
    expect([revealed?.start, revealed?.end, revealed?.range?.toString()]).toEqual([5, 16, query]);
    anchor.getBoundingClientRect = () => new window.DOMRect(0, 400 - view.viewport.scrollTop, 500, 40);
    await view.scroll(310);
    const prompt: TranscriptEntry = { kind: "prompt", ts: 12_000, text: "Continue", truncated: false };
    await view.update([...entries, prompt, { ...tool, ts: 12_001 }]);
    await frame();
    expect(view.container.querySelectorAll("[data-log-turn]")).toHaveLength(2);
    expect(view.container.querySelector("[data-log-running]")).not.toBeNull();
    await act(async () => view.render("q", false));
    view.resize(1200);
    await frame();
    expect(view.container.querySelector("[data-log-running]")).toBeNull();
    expect(view.viewport.scrollTop).toBe(310);
    expect(view.container.querySelector("[data-transcript-entry='35']")).toBe(anchor);
  } finally {
    await view.close();
  }
});

test("pausing does not keep every subsequent finished turn expanded", async () => {
  let entries = Array.from({ length: 20 }, (_, index) => text(index));
  const view = await mount(entries);
  try {
    view.resize(1000);
    await frame();
    const anchor = required(view.container, "[data-transcript-entry='18']");
    anchor.getBoundingClientRect = () => new window.DOMRect(0, 420 - view.viewport.scrollTop, 500, 40);
    await view.scroll(300);
    for (let turn = 1; turn <= 10; turn++) {
      const ts = 2000 + turn * 10;
      entries = [...entries, { kind: "prompt", ts, text: "Next turn", truncated: false }, { ...tool, ts: ts + 1 }];
      await view.update(entries);
      await frame();
      expect(view.container.querySelectorAll("[data-log-turn] > details[open]")).toHaveLength(2);
      expect(view.container.querySelector("[data-transcript-entry='18']")).toBe(anchor);
      expect(view.viewport.scrollTop).toBe(300);
    }
  } finally {
    await view.close();
  }
});

test("a late earlier timestamp does not move the displayed window off the reader's entry", async () => {
  const entries = Array.from({ length: 100 }, (_, index) => text(index));
  const view = await mount(entries);
  try {
    view.resize(1000);
    await frame();
    const anchor = required(view.container, "[data-transcript-entry='99']");
    anchor.getBoundingClientRect = () => new window.DOMRect(0, 425 - view.viewport.scrollTop, 500, 40);
    await view.scroll(300);
    await view.update([...entries, { ...text(100), ts: 999 }, text(101)]);
    await frame();
    expect(view.container.querySelector("[data-transcript-entry='100']")).toBe(anchor);
    expect(view.viewport.scrollTop).toBe(300);
    expect(anchor.textContent).toContain("Line 99");
    expect(view.container.querySelector("[data-transcript-anchor='newer']")?.textContent).toBe("Newer logs (1)");
  } finally {
    await view.close();
  }
});

test("a completing tool keeps its open output and reader position while paused", async () => {
  const entries = [tool, ...Array.from({ length: 100 }, (_, index) => text(index + 1))];
  const view = await mount(entries);
  try {
    view.resize(1000);
    await frame();
    const anchor = required(view.container, "[data-transcript-entry='0']");
    await act(async () => required(anchor, "summary").click());
    anchor.getBoundingClientRect = () => new window.DOMRect(0, 350 - view.viewport.scrollTop, 500, 250);
    await view.scroll(300);
    await view.update([{ ...tool, status: "completed", output: "Final output" }, ...entries.slice(1)]);
    view.resize(1100);
    await frame();
    expect(view.viewport.scrollTop).toBe(300);
    expect(view.container.querySelector("[data-transcript-entry='0']")).toBe(anchor);
    expect(anchor.querySelector("details")?.hasAttribute("aria-busy")).toBe(false);
    expect(anchor.querySelector("[data-find-document='0:output']")?.textContent).toBe("Final output");
    expect(showMore(view.container)?.textContent).toBe("Show more logs (75)");
  } finally {
    await view.close();
  }
});

test("paused recent rows keep their identity and offset across out-of-order inserts", async () => {
  const entries = Array.from({ length: 100 }, (_, index) => text(index));
  const view = await mount(entries);
  try {
    view.resize(1000);
    await frame();
    const anchor = required(view.container, "[data-transcript-entry='97']");
    let position = 320;
    anchor.getBoundingClientRect = () => new window.DOMRect(0, 100 + position - view.viewport.scrollTop, 500, 40);
    await view.scroll(300);
    const inserted = Array.from({ length: 100 }, (_, index) => ({ ...text(100 + index), ts: 1097.5 }));
    await view.update([...entries, ...inserted]);
    position += 40;
    view.resize(1040);
    await frame();
    expect(view.container.querySelector("[data-transcript-entry='97']") === anchor).toBe(true);
    expect(anchor.textContent).toContain("Line 97");
    expect(anchor.getBoundingClientRect().top).toBe(120);
    expect(view.viewport.scrollTop).toBe(340);
    expect(view.container.querySelectorAll("[data-transcript-entry]")).toHaveLength(25);
    const match = [...view.sources].flatMap((source) => [...source.matches("Line 150")].flat())[0];
    expect(match?.target).toBeUndefined();
    await act(async () => match?.reveal?.());
    expect(view.container.querySelector("[data-find-document='148:text']")?.textContent).toBe("Line 150");
    expect(view.container.querySelectorAll("[data-transcript-entry]").length).toBeLessThanOrEqual(50);
  } finally {
    await view.close();
  }
});

test.each([false, true])("jump to latest reveals the final line after completion (new turn: %s)", async (newTurn) => {
  const entries = Array.from({ length: 100 }, (_, index) => text(index));
  const view = await mount(entries);
  try {
    view.resize(1000);
    await frame();
    const anchor = required(view.container, "[data-transcript-entry='97']");
    anchor.getBoundingClientRect = () => new window.DOMRect(0, 420 - view.viewport.scrollTop, 500, 40);
    await view.scroll(300);
    const prompt: TranscriptEntry = { kind: "prompt", ts: 1100, text: "Final turn", truncated: false };
    await view.update(newTurn ? [...entries, prompt, text(101)] : [...entries, text(100)]);
    await act(async () => view.render("q", false));
    await frame();
    const selector = newTurn ? "[data-log-turn='2'] [data-transcript-entry='1']" : "[data-transcript-entry='100']";
    expect(view.container.querySelector(selector)).toBeNull();
    expect(view.viewport.scrollTop).toBe(300);
    await act(async () => view.jump()?.click());
    const final = required(view.container, selector);
    expect(final.closest("details")?.open).toBe(true);
    expect(final.textContent).toContain(newTurn ? "Line 101" : "Line 100");
    final.getBoundingClientRect = () => new window.DOMRect(0, 1280 - view.viewport.scrollTop, 500, 40);
    view.resize(1240);
    await frame();
    expect(view.viewport.scrollTop).toBe(1040);
    expect(final.getBoundingClientRect().bottom).toBeLessThanOrEqual(view.viewport.getBoundingClientRect().bottom);
    expect(final.getBoundingClientRect().top).toBeGreaterThanOrEqual(view.viewport.getBoundingClientRect().top);
    expect(view.jump()).toBeUndefined();
    expect(view.container.querySelector(selector) === final).toBe(true);
  } finally {
    await view.close();
  }
});

test.each([false, true])("following keeps the final line visible through completion (late new turn: %s)", async (lateTurn) => {
  const entries = Array.from({ length: 100 }, (_, index) => text(index));
  const view = await mount(entries);
  try {
    view.resize(1000);
    await frame();
    expect(view.viewport.scrollTop).toBe(800);
    const prompt: TranscriptEntry = { kind: "prompt", ts: 1100, text: "Final turn", truncated: false };
    const selector = lateTurn ? "[data-log-turn='2'] [data-transcript-entry='1']" : "[data-transcript-entry='100']";
    if (!lateTurn) await view.update([...entries, text(100)]);
    const beforeCompletion = view.container.querySelector(selector);
    if (!lateTurn) expect(beforeCompletion?.textContent).toContain("Line 100");
    await act(async () => view.render("q", false));
    if (lateTurn) await view.update([...entries, prompt, text(101)]);
    const final = required(view.container, selector);
    if (!lateTurn) expect(final === beforeCompletion).toBe(true);
    expect(final.textContent).toContain(lateTurn ? "Line 101" : "Line 100");
    expect(final.closest("details")?.open).toBe(true);
    expect(view.container.querySelectorAll("[data-log-turn] > details[open]")).toHaveLength(1);
    final.getBoundingClientRect = () => new window.DOMRect(0, 1280 - view.viewport.scrollTop, 500, 40);
    view.resize(1240);
    await frame();
    expect(view.viewport.scrollTop).toBe(1040);
    expect(final.getBoundingClientRect().bottom).toBeLessThanOrEqual(view.viewport.getBoundingClientRect().bottom);
    expect(final.getBoundingClientRect().top).toBeGreaterThanOrEqual(view.viewport.getBoundingClientRect().top);
    expect(view.jump()).toBeUndefined();
  } finally {
    await view.close();
  }
});

test("opening an already completed quest does not expand its tail automatically", async () => {
  const view = await mount([text(0)], false);
  try {
    await frame();
    expect(view.container.querySelector("[data-log-turn] details")?.hasAttribute("open")).toBe(false);
    expect(view.container.querySelector("[data-transcript-entry]")).toBeNull();
    await act(async () => view.render("q", true));
    await act(async () => view.render("q", false));
    expect(view.container.querySelector("[data-transcript-entry]")?.textContent).toContain("Line 0");
    await view.update([text(1)], "other");
    await act(async () => view.render("other", false));
    expect(view.container.querySelector("[data-log-turn] details")?.hasAttribute("open")).toBe(false);
  } finally {
    await view.close();
  }
});
