import { afterAll, afterEach, expect, spyOn, test } from "bun:test";
import { QueryClient, QueryClientProvider, QueryObserver } from "@tanstack/react-query";
import { createApiClient, type Fetcher } from "@arise/client";
import { Window } from "happy-dom";
import { act, useState, type ReactNode } from "react";
import { api, setHttpClient } from "./api";
import { GraphView } from "./components/GraphView";
import { LogsPage } from "./pages/LogsPage";
import { connectLive, FALLBACK_MS } from "./live";
import { REFRESH_WINDOW, shouldRefetchOnMount } from "./live-scheduler";
import type { DagLayout } from "./dag";
import { useJsonDraft } from "./json-draft";
import { Board } from "./pages/QuestBoard";
import type { Quest } from "./api";
import * as lanes from "./lanes";
import { usePaging } from "./components/Pager";
import { findJump, jumpToLatest, logHistory, mockLogScroll } from "./log-test-support";

const window = new Window({ url: "http://performance.test" });
class Source extends window.EventTarget {
  static instances: Source[] = [];
  closed = false;
  constructor(readonly url: string) { super(); Source.instances.push(this); }
  close() { this.closed = true; }
  send(type: string, data: string, lastEventId = "") { this.dispatchEvent(new window.MessageEvent(type, { data, lastEventId })); }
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

async function render(node: ReactNode, fetchLogs: Fetcher = async () => Response.json({ entries: [], path: "fixture", cursor: "0" })) {
  document.documentElement.setAttribute("data-motion", "reduce");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  setHttpClient(createApiClient("http://performance.test", fetchLogs));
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

function clockFixture() {
  let now = 0;
  const jobs = new Map<ReturnType<typeof setTimeout>, { end: number; run: () => void }>();
  return {
    now: () => now,
    later(run: () => void, delay: number) {
      const id = setTimeout(() => undefined, 0);
      clearTimeout(id);
      jobs.set(id, { end: now + delay, run });
      return id;
    },
    cancel: (id: ReturnType<typeof setTimeout>) => { jobs.delete(id); },
    advance(ms: number) {
      const target = now + ms;
      while (jobs.size > 0) {
        const next = [...jobs.entries()].sort(([, a], [, b]) => a.end - b.end)[0];
        if (!next || next[1].end > target) break;
        const [id, { end, run }] = next;
        jobs.delete(id);
        now = end;
        run();
      }
      now = target;
    },
  };
}

function liveFixture() {
  const clock = clockFixture();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const stop = connectLive(client, clock);
  const source = Source.instances[0];
  if (!source) throw new Error("Missing live source");
  cleanup = () => { stop(); client.clear(); };
  return { clock, client, stop, source };
}

const cronChange = '[{"entity":"cron","repoId":null,"entity_id":"demo"},{"entity":"cron_runs","jobKey":"demo"}]';

test("watch instance creation and deletion refresh only the cron list without a run notice", async () => {
  const { clock, client, source } = liveFixture();
  let items: { id: string }[] = [];
  const requests: string[] = [];
  setHttpClient(createApiClient("http://performance.test", async (input) => {
    const path = new URL(String(input)).pathname;
    requests.push(path);
    return Response.json({ items: path === "/api/cron" ? items : [] });
  }));
  const jobs = new QueryObserver(client, { queryKey: ["cron"], queryFn: api.cron });
  const history = new QueryObserver(client, { queryKey: ["cron", "runs", "demo"], queryFn: () => api.cronRuns("demo") });
  const offJobs = jobs.subscribe(() => undefined);
  const offHistory = history.subscribe(() => undefined);
  try {
    await Promise.all([jobs.refetch(), history.refetch()]);
    items = [{ id: "watch:instance" }];
    source.send("change", '[{"entity":"watch_instances","entity_id":"instance","op":"insert"}]');
    await Bun.sleep(0);
    expect(jobs.getCurrentResult().data?.items.map(({ id }) => id)).toEqual(["watch:instance"]);
    clock.advance(REFRESH_WINDOW);
    items = [];
    source.send("change", '[{"entity":"watch_instances","entity_id":"instance","op":"delete"}]');
    await Bun.sleep(0);
    expect(jobs.getCurrentResult().data?.items).toEqual([]);
    expect(requests.filter((path) => path === "/api/cron")).toHaveLength(3);
    expect(requests.filter((path) => path !== "/api/cron")).toHaveLength(1);
  } finally {
    offJobs();
    offHistory();
  }
});

test("10k cron rows retain identity through sustained overlapping SSE bursts and bound actual HTTP requests", async () => {
  const { clock, client, source, stop } = liveFixture();
  const requests: string[] = [];
  const items = Array.from({ length: 10_000 }, (_, index) => ({ id: String(index) }));
  setHttpClient(createApiClient("http://performance.test", async (input) => {
    requests.push(String(input));
    return Response.json({ items });
  }));
  const jobs = new QueryObserver(client, { queryKey: ["cron"], queryFn: api.cron });
  const history = new QueryObserver(client, { queryKey: ["cron", "runs", "demo"], queryFn: () => api.cronRuns("demo") });
  const offJobs = jobs.subscribe(() => undefined);
  const offHistory = history.subscribe(() => undefined);
  try {
    await Promise.all([jobs.refetch(), history.refetch()]);
    const first = jobs.getCurrentResult().data?.items;
    expect(first).toHaveLength(10_000);
    for (let windowIndex = 0; windowIndex < 4; windowIndex++) {
      for (let i = 0; i < 300; i++) source.send("change", cronChange);
      await Bun.sleep(0);
      expect(requests).toHaveLength(4 + windowIndex * 2);
      clock.advance(REFRESH_WINDOW);
    }
    await Bun.sleep(0);
    expect(requests).toHaveLength(12);
    expect(jobs.getCurrentResult().data?.items).toBe(first);
    source.send("change", cronChange);
    stop();
    clock.advance(FALLBACK_MS);
    expect(source.closed).toBe(true);
    expect(requests).toHaveLength(12);
  } finally {
    offJobs();
    offHistory();
  }
});

test("inflight work queues one read; hidden views defer and ready stops disconnected fallback", async () => {
  const { clock, client, source } = liveFixture();
  let reads = 0;
  let held: ((response: Response) => void) | undefined;
  let visible = true;
  const original = Object.getOwnPropertyDescriptor(document, "visibilityState");
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visible ? "visible" : "hidden" });
  setHttpClient(createApiClient("http://performance.test", async () => {
    reads++;
    return reads === 2 ? new Promise((resolve) => { held = resolve; }) : Response.json({ items: [] });
  }));
  const jobs = new QueryObserver(client, { queryKey: ["cron"], queryFn: api.cron });
  const off = jobs.subscribe(() => undefined);
  try {
    await jobs.refetch();
    source.send("ready", "{}");
    source.send("change", cronChange);
    clock.advance(REFRESH_WINDOW);
    expect(reads).toBe(2);
    held?.(Response.json({ items: [] }));
    await Bun.sleep(0);
    expect(reads).toBe(3);
    visible = false;
    source.send("error", "");
    source.send("change", "malformed");
    clock.advance(FALLBACK_MS * 2);
    expect(reads).toBe(3);
    expect(client.getQueryState(["cron"])?.isInvalidated).toBe(true);
    visible = true;
    document.dispatchEvent(new Event("visibilitychange"));
    await Bun.sleep(0);
    expect(reads).toBe(4);
    clock.advance(FALLBACK_MS);
    await Bun.sleep(0);
    expect(reads).toBe(5);
    source.send("ready", "{}");
    clock.advance(REFRESH_WINDOW);
    await Bun.sleep(0);
    expect(reads).toBe(6);
    clock.advance(FALLBACK_MS * 2);
    expect(reads).toBe(6);
  } finally {
    off();
    if (original) Object.defineProperty(document, "visibilityState", original);
    else Reflect.deleteProperty(document, "visibilityState");
  }
});

test("inactive keys stay stale and get one scheduled read when observed again", async () => {
  const { clock, client, source } = liveFixture();
  let reads = 0;
  setHttpClient(createApiClient("http://performance.test", async () => {
    reads++;
    return Response.json({ items: [] });
  }));
  const queryKey = ["cron"];
  await client.fetchQuery({ queryKey, queryFn: api.cron });
  source.send("ready", "{}");
  source.send("change", cronChange);
  clock.advance(REFRESH_WINDOW);
  expect(reads).toBe(1);
  expect(client.getQueryState(queryKey)?.isInvalidated).toBe(true);
  const off = new QueryObserver(client, {
    queryKey, queryFn: api.cron, refetchOnMount: (query) => shouldRefetchOnMount(client, query.queryHash),
  }).subscribe(() => undefined);
  try {
    await Bun.sleep(0);
    expect(reads).toBe(2);
    clock.advance(REFRESH_WINDOW);
    expect(reads).toBe(2);
  } finally {
    off();
  }
});

test("resuming the filtered log tail catches up in order across repeated pauses", async () => {
  const history = logHistory(() => Source.instances);
  history.emit("snapshot");
  const pending = Promise.withResolvers<void>();
  const { container, client } = await render(<LogsPage />, async (input) => {
    if (new URL(String(input)).searchParams.get("level") === "warn") await pending.promise;
    return history.snapshot(String(input));
  });
  const oldSource = Source.instances[0];
  const level = required<HTMLButtonElement>(container, '[role="combobox"][aria-label="Min level"]');
  await act(async () => level.click());
  await act(async () => [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((option) => option.textContent?.endsWith("warn"))?.click());
  const toggle = async (value: string) => act(async () => required<HTMLInputElement>(container, `input[value="${value}"]`).click());
  expect(client.getQueryState(["logs", "warn"])?.fetchStatus).toBe("fetching");
  await toggle("paused");
  oldSource?.send("log", JSON.stringify({ id: "stale", ts: 100, level: "info", msg: "obsolete callback", fields: {} }));
  await flush();
  expect(required(container, '[role="log"]').textContent).not.toContain("obsolete callback");
  expect(oldSource?.closed).toBe(true);
  await act(async () => { pending.resolve(); await Bun.sleep(20); });
  await toggle("live");
  expect(level.textContent).toContain("warn");
  const search = required<HTMLInputElement>(container, 'input[aria-label="Search logs"]');
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(search, "quest-208");
    search.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const rows = () => [...container.querySelectorAll('[role="log"] [data-nav-item]')].map((row) => row.children[2]?.firstChild?.textContent);
  await act(async () => history.emit("before pause"));
  const firstSource = Source.instances.at(-1);
  await toggle("paused");
  expect(firstSource?.closed).toBe(true);
  history.emit("during pause");
  expect(rows()).toEqual(["snapshot", "before pause"]);
  await act(async () => jumpToLatest(container));
  await act(async () => history.replay());
  await flush();
  expect(rows()).toEqual(["snapshot", "before pause", "during pause"]);
  expect(firstSource?.url).toBe("/api/logs/stream?level=warn&cursor=1");
  expect(Source.instances.at(-1)?.url).toBe("/api/logs/stream?level=warn&cursor=2");
  await act(async () => history.emit("after resume"));
  await toggle("paused");
  firstSource?.send("log", JSON.stringify({ id: "stale", ts: 100, level: "warn", msg: "obsolete callback", fields: { questId: "quest-208" } }));
  history.emit("identical");
  history.emit("identical");
  history.emit("below minimum", "info");
  history.emit("other quest", "warn", "another");
  history.emit("filtered checkpoint", "info");
  await toggle("live");
  await act(async () => history.replay());
  await flush();
  expect(rows()).toEqual(["snapshot", "before pause", "during pause", "after resume", "identical", "identical"]);
  expect(Source.instances.at(-1)?.url).toBe("/api/logs/stream?level=warn&cursor=4");
  expect(search.value).toBe("quest-208");
  expect(level.textContent).toContain("warn");
  await toggle("paused");
  await toggle("live");
  expect(Source.instances.at(-1)?.url).toBe("/api/logs/stream?level=warn&cursor=9");
});

test("jumping from log history restores following across page boundaries", async () => {
  window.localStorage.setItem("arise.pageSize", "25");
  const history = logHistory(() => Source.instances);
  for (let index = 1; index <= 49; index += 1) history.emit(`Entry ${index}`);
  const { container } = await render(<LogsPage />, (input) => Promise.resolve(history.snapshot(String(input))));
  const log = required<HTMLElement>(container, "[role=log]");
  const page = () => required(container, '[aria-current="page"]').textContent;
  expect(page()).toBe("2");
  expect(Array.from(log.querySelectorAll("[data-nav-item]")).at(-1)?.getAttribute("data-nav-item")).toBe("file-49");
  await act(async () => required<HTMLElement>(container, '[aria-label="Previous page"]').click());
  const rows = log.textContent;
  await act(async () => history.emit("Entry 50"));
  await flush();
  expect(page()).toBe("1");
  expect(log.textContent).toBe(rows);
  expect(Source.instances[0]?.closed).toBe(false);
  await act(async () => jumpToLatest(container));
  expect(page()).toBe("2");
  expect(Array.from(log.querySelectorAll("[data-nav-item]")).at(-1)?.getAttribute("data-nav-item")).toBe("file-50");
  expect(document.activeElement).toBe(log);
  await act(async () => history.emit("Entry 51"));
  await flush();
  expect(page()).toBe("3");
  expect(Array.from(log.querySelectorAll("[data-nav-item]")).at(-1)?.getAttribute("data-nav-item")).toBe("file-51");
});

test("scrolling up on a single log page keeps the review stable until jumping", async () => {
  const history = logHistory(() => Source.instances);
  history.emit("existing entry");
  const { container } = await render(<LogsPage />, (input) => Promise.resolve(history.snapshot(String(input))));
  const log = required<HTMLElement>(container, "[role=log]");
  await act(async () => mockLogScroll(log));
  await act(async () => history.emit("newest entry"));
  await flush();
  expect(log.scrollTop).toBe(100);
  expect(log.textContent).not.toContain("newest entry");
  expect(container.querySelector('[aria-label="Log entries pagination"]')).toBeNull();
  const jump = findJump(container);
  expect(jump && !log.contains(jump)).toBe(true);
  await act(async () => jump?.click());
  expect(log.textContent).toContain("newest entry");
  expect(log.scrollTop).toBe(log.scrollHeight);
  expect(findJump(container)).toBeUndefined();
});

test("log bursts retain one thousand entries with bounded DOM and preserve paused review history", async () => {
  window.localStorage.setItem("arise.pageSize", "25");
  const { container } = await render(<LogsPage />);
  const source = Source.instances.find((entry) => entry.url.includes("/logs/stream"));
  if (!source) throw new Error("Missing log source");
  await act(async () => {
    for (let index = 0; index < 2000; index += 1) source.send("log", JSON.stringify({ id: String(index), ts: index, level: "info", msg: `Entry ${index}`, fields: {} }));
  });
  expect(frames.size).toBe(1);
  await flush();
  const log = required<HTMLElement>(container, "[role=log]");
  expect(log.querySelectorAll("[data-nav-item]")).toHaveLength(25);
  expect(Array.from(log.querySelectorAll("[data-nav-item]")).at(-1)?.getAttribute("data-nav-item")).toBe("file-1999");
  expect(log.textContent).toContain("Entry 1999");
  expect(container.textContent).toContain("of 1000");
  await act(async () => required<HTMLButtonElement>(container, '[aria-label="Previous page"]').click());
  const history = log.textContent;
  await act(async () => source.send("log", JSON.stringify({ id: "2000", ts: 2000, level: "info", msg: "new tail", fields: {} })));
  await flush();
  expect(log.textContent).not.toContain("new tail");
  expect(log.textContent).toBe(history);
  const pause = required<HTMLInputElement>(container, 'input[value="paused"]');
  await act(async () => pause.click());
  expect(source.closed).toBe(true);
  expect(log.querySelectorAll("[data-nav-item]")).toHaveLength(25);
  await act(async () => jumpToLatest(container));
  expect(Array.from(log.querySelectorAll("[data-nav-item]")).at(-1)?.getAttribute("data-nav-item")).toBe("file-2000");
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
