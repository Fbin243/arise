import { afterAll, afterEach, expect, spyOn, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createApiClient } from "@arise/client";
import { Window } from "happy-dom";
import { act, useState, type ReactNode } from "react";
import { setHttpClient } from "./api";
import { GraphView } from "./components/GraphView";
import { LogsPage } from "./pages/LogsPage";
import { useLiveUpdates } from "./live";
import type { DagLayout } from "./dag";
import { useJsonDraft } from "./json-draft";
import { Board } from "./pages/QuestBoard";
import type { Quest } from "./api";
import * as lanes from "./lanes";
import { usePaging } from "./components/Pager";

const window = new Window({ url: "http://performance.test" });
class Source extends window.EventTarget {
  static instances: Source[] = [];
  closed = false;
  constructor(readonly url: string) { super(); Source.instances.push(this); }
  close() { this.closed = true; }
  send(type: string, data: string) { this.dispatchEvent(new window.MessageEvent(type, { data })); }
}
const frames = new Map<number, FrameRequestCallback>();
let frameId = 0;
Object.defineProperty(window, "requestAnimationFrame", { value: (callback: FrameRequestCallback) => {
  const id = ++frameId; frames.set(id, callback); return id;
} });
Object.defineProperty(window, "cancelAnimationFrame", { value: (id: number) => { frames.delete(id); } });
const originals = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  window, document: window.document, Node: window.Node, Element: window.Element, HTMLElement: window.HTMLElement,
  HTMLInputElement: window.HTMLInputElement, HTMLButtonElement: window.HTMLButtonElement,
  MutationObserver: window.MutationObserver, ResizeObserver: window.ResizeObserver, EventSource: Source,
  Event: window.Event, MessageEvent: window.MessageEvent, PointerEvent: window.PointerEvent,
  WheelEvent: window.WheelEvent, IS_REACT_ACT_ENVIRONMENT: true,
})) {
  originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}
const { createRoot } = await import("react-dom/client");
let cleanup = () => undefined;
afterEach(async () => {
  await act(async () => cleanup());
  frames.clear();
  Source.instances = [];
});
afterAll(async () => {
  for (const [key, descriptor] of originals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  await window.happyDOM.close();
});

async function render(node: ReactNode) {
  document.documentElement.setAttribute("data-motion", "reduce");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  setHttpClient(createApiClient("http://performance.test", async () => Response.json({ entries: [], path: "fixture" })));
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  cleanup = () => { root.unmount(); client.clear(); container.remove(); };
  await act(async () => root.render(<QueryClientProvider client={client}>{node}</QueryClientProvider>));
  await act(async () => { await Bun.sleep(20); });
  return { container, client };
}

async function flush() {
  await act(async () => {
    const pending = [...frames.values()];
    frames.clear();
    for (const callback of pending) callback(performance.now());
  });
}

function required<T extends Element>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error(`Missing ${selector}`);
  return element;
}

test("large graph zoom bursts share a frame and do not rebuild static node contents", async () => {
  const layout: DagLayout = { width: 1000, height: 500, edges: [], nodes: Array.from({ length: 1000 }, (_, index) => ({
    id: String(index), kind: "agent", stage: "work", bot: null, waits: [], x: index, y: index, layer: 0,
  })) };
  let renders = 0;
  const { container } = await render(<GraphView layout={layout} label="Large graph" render={(node) => { renders += 1; return <button type="button">{node.id}</button>; }} />);
  await flush();
  expect(renders).toBe(1000);
  const before = required<HTMLOutputElement>(container, "output").textContent;
  await act(async () => {
    for (let index = 0; index < 10; index += 1) required<HTMLButtonElement>(container, '[aria-label="Zoom in"]').click();
  });
  expect(frames.size).toBe(1);
  await flush();
  expect(renders).toBe(1000);
  expect(required<HTMLOutputElement>(container, "output").textContent).not.toBe(before);
  await act(async () => required<HTMLButtonElement>(container, "[data-node] button").click());
  expect(renders).toBe(2000);
});

test("graph pan, wheel and focus updates preserve static content and combine frame state", async () => {
  const layout: DagLayout = { width: 1000, height: 500, edges: [{
    id: "edge", from: "one", to: "two", kind: "needs", back: false, points: [{ x: 0, y: 0 }, { x: 500, y: 200 }],
  }], nodes: ["one", "two"].map((id, index) => ({ id, kind: "agent", stage: "work", bot: null, waits: [],
    x: index * 500, y: index * 200, layer: index })) };
  let renders = 0;
  const { container } = await render(<GraphView layout={layout} label="Interactive graph" render={(node) => { renders += 1; return <button type="button">{node.id}</button>; }} />);
  await flush();
  const box = required<HTMLElement>(container, '[role="presentation"]');
  Object.defineProperty(box, "setPointerCapture", { value: () => undefined });
  const transform = () => box.firstElementChild?.getAttribute("style");
  const before = transform();
  await act(async () => {
    box.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 1, button: 0, clientX: 10, clientY: 10 }));
    for (const x of [12, 20, 30]) box.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: x, clientY: 20 }));
    box.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 1 }));
  });
  await flush();
  expect(transform()).not.toBe(before);
  expect(renders).toBe(2);
  const panned = transform();
  const wheel = new WheelEvent("wheel", { bubbles: true, cancelable: true, ctrlKey: true, deltaY: -10, clientX: 10, clientY: 10 });
  Object.defineProperties(wheel, { ctrlKey: { value: true }, clientX: { value: 10 }, clientY: { value: 10 } });
  await act(async () => { box.dispatchEvent(wheel); });
  await flush();
  expect(wheel.defaultPrevented).toBe(true);
  expect(transform()).not.toBe(panned);
  await act(async () => required<HTMLButtonElement>(container, '[data-node="two"] button').focus());
  await flush();
  expect(renders).toBe(2);
  await act(async () => required<HTMLButtonElement>(container, '[aria-label="Zoom out"]').click());
  await flush();
  await act(async () => [...container.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent?.includes("100%"))?.click());
  await flush();
  expect(container.querySelector("output")?.textContent).toBe("100%");
});

test("quest age clocks do not regroup or rerender board cards every second", async () => {
  const group = spyOn(lanes, "groupByLane");
  try {
    const quest: Quest = { id: "clock", repoId: "r", title: "Clock task", branch: null, slug: "clock",
      stage: "planning", activity: "active", status: "running", lane: "working", needsHumanReason: null,
      worktree: null, pause: null, progress: [], labels: {}, facts: {}, plan: null, fixLoops: 0,
      costUsd: 0, createdAt: 0, startedAt: null, updatedAt: Date.now() - 59_000 };
    const { container } = await render(<Board quests={[quest]} open={null} onOpen={() => undefined} />);
    expect(group).toHaveBeenCalledTimes(1);
    const before = container.textContent;
    await act(async () => { await Bun.sleep(1100); });
    expect(group).toHaveBeenCalledTimes(1);
    expect(container.textContent).not.toBe(before);
  } finally { group.mockRestore(); }
});

function Live() { useLiveUpdates(); return null; }

test("change bursts invalidate only affected quests, reconcile reconnects and cancel on unmount", async () => {
  const { client } = await render(<Live />);
  const invalidations = spyOn(client, "invalidateQueries");
  const source = Source.instances[0];
  if (!source) throw new Error("Missing live source");
  await act(async () => {
    for (let index = 0; index < 200; index += 1) source.send("change", JSON.stringify([{ entity: "quests", entity_id: "one", questId: "one" }]));
    await Bun.sleep(70);
  });
  expect(invalidations.mock.calls.map(([options]) => options?.queryKey)).toEqual([
    ["quests"], ["quest", "one"], ["timeline", "one"], ["transcript", "one"],
  ]);
  invalidations.mockClear();
  await act(async () => { source.send("ready", "{}"); await Bun.sleep(70); });
  expect(invalidations.mock.calls.map(([options]) => options?.queryKey)).toEqual([
    ["quests"], ["quest"], ["timeline"], ["transcript"], ["watches"],
  ]);
  invalidations.mockClear();
  source.send("change", "[]");
  await act(async () => cleanup());
  cleanup = () => undefined;
  await Bun.sleep(70);
  expect(source.closed).toBe(true);
  expect(invalidations).not.toHaveBeenCalled();
  invalidations.mockRestore();
});

test("log bursts retain one thousand entries with bounded DOM and preserve paused and unpinned history", async () => {
  window.localStorage.setItem("arise.pageSize", "25");
  const { container } = await render(<LogsPage />);
  const source = Source.instances.find((entry) => entry.url.includes("/logs/stream"));
  if (!source) throw new Error("Missing log source");
  await act(async () => {
    for (let index = 0; index < 2000; index += 1) source.send("log", JSON.stringify({ ts: index, level: "info", msg: `Entry ${index}`, fields: {} }));
  });
  expect(frames.size).toBe(1);
  await flush();
  const log = required<HTMLElement>(container, "[role=log]");
  expect(log.querySelectorAll("[data-nav-item]")).toHaveLength(25);
  expect(log.textContent).toContain("Entry 1999");
  expect(container.textContent).toContain("of 1000");
  await act(async () => required<HTMLButtonElement>(container, '[aria-label="Previous page"]').click());
  const history = log.textContent;
  await act(async () => source.send("log", JSON.stringify({ ts: 2000, level: "info", msg: "new tail", fields: {} })));
  await flush();
  expect(log.textContent).not.toContain("new tail");
  expect(log.textContent).not.toBe(history);
  const pause = required<HTMLInputElement>(container, 'input[value="paused"]');
  await act(async () => pause.click());
  expect(source.closed).toBe(true);
  expect(log.querySelectorAll("[data-nav-item]")).toHaveLength(25);
  expect(container.textContent).toContain("of 1000");
});

function ConfigDraft() {
  const [source, setSource] = useState({ value: "initial" });
  const draft = useJsonDraft(source);
  return <>
    <textarea aria-label="Draft" value={draft.text} onChange={(event) => draft.setText(event.target.value)} />
    <output>{draft.changed ? "server changed" : "current"}</output>
    <button type="button" onClick={() => setSource({ value: "remote" })}>Refetch</button>
    <button type="button" onClick={() => setSource({ value: "edited" })}>Acknowledge</button>
  </>;
}

function IndexedFilter({ items, project }: { items: { value: string }[]; project: (item: { value: string }) => string }) {
  const [filtered, setFiltered] = useState(false);
  const visible = filtered ? items.slice(0, 10) : items;
  const paging = usePaging(visible, "Cached projections", "", project);
  return <div ref={paging.findRef}>
    <button type="button" onClick={() => setFiltered((value) => !value)}>Filter index</button>
    {paging.rows.map((item) => <p key={item.value} {...paging.findProps(item)}>{item.value}</p>)}
  </div>;
}

test("paging filters reuse explicit safe projections instead of formatting every retained row again", async () => {
  const items = Array.from({ length: 10_000 }, (_, index) => ({ value: String(index) }));
  let projections = 0;
  const { container } = await render(<IndexedFilter items={items} project={(item) => { projections += 1; return item.value; }} />);
  expect(projections).toBe(10_000);
  await act(async () => required<HTMLButtonElement>(container, "button").click());
  await act(async () => required<HTMLButtonElement>(container, "button").click());
  expect(projections).toBe(10_000);
  expect(container.querySelectorAll("p").length).toBeLessThanOrEqual(25);
});

test("JSON editor refetches preserve dirty text and acknowledge saved drafts without remounting", async () => {
  const { container } = await render(<ConfigDraft />);
  const area = required<HTMLTextAreaElement>(container, "textarea");
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set?.call(area, '{\n  "value": "edited"\n}');
    area.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => required<HTMLButtonElement>(container, "button").click());
  expect(required<HTMLTextAreaElement>(container, "textarea")).toBe(area);
  expect(area.value).toContain("edited");
  expect(container.querySelector("output")?.textContent).toBe("server changed");
  await act(async () => required<HTMLButtonElement>(container, "button:last-child").click());
  expect(area.value).toContain("edited");
  expect(container.querySelector("output")?.textContent).toBe("current");
});
