import { afterAll, afterEach, expect, jest, test } from "bun:test";
import { createApiClient } from "@arise/client";
import { environmentManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Window } from "happy-dom";
import { act, createElement, Fragment, type ReactNode } from "react";
import { displayOf } from "../../../core/src/lifecycle";
import { Store } from "../../../core/src/store/index";
import { type Change, ChangeBroadcaster } from "../../../server/src/infra/cdc";
import { type QuestDetail, setHttpClient } from "../api";
import { CommandPalette } from "../components/CommandPalette";
import { useLiveUpdates } from "../live";
import { isEventStreamReady } from "../sse";
import { QuestsPage } from "./QuestsPage";

const window = new Window({ url: "http://quest-freshness.test" });
class Source extends window.EventTarget {
  static instances: Source[] = [];
  closed = false;
  constructor(readonly url: string) {
    super();
    Source.instances.push(this);
  }
  close() {
    this.closed = true;
  }
  send(type: string, data = "") {
    this.dispatchEvent(new window.MessageEvent(type, { data }));
  }
}

const saved = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  window,
  document: window.document,
  navigator: window.navigator,
  HTMLElement: window.HTMLElement,
  HTMLInputElement: window.HTMLInputElement,
  HTMLTextAreaElement: window.HTMLTextAreaElement,
  MutationObserver: window.MutationObserver,
  ResizeObserver: window.ResizeObserver,
  Event: window.Event,
  EventSource: Source,
  IS_REACT_ACT_ENVIRONMENT: true,
})) {
  saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}
const { createRoot } = await import("react-dom/client");
const serverEnvironment = environmentManager.isServer();
const visibility = { value: "visible", configurable: true };
let cleanup = () => undefined;

afterEach(async () => {
  await act(cleanup);
  Source.instances = [];
  Reflect.deleteProperty(document, "visibilityState");
  jest.useRealTimers();
  environmentManager.setIsServer(() => serverEnvironment);
});
afterAll(async () => {
  for (const [key, descriptor] of saved) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  await window.happyDOM.close();
});

function quest(id: string, title: string): QuestDetail {
  return {
    id, title, repoId: "repo", branch: null, slug: id, stage: "done", activity: "inactive",
    status: "done", lane: "done", needsHumanReason: null, worktree: null, pause: null,
    progress: [], labels: {}, facts: {}, plan: null, fixLoops: 0, costUsd: 0, createdAt: 0,
    startedAt: null, updatedAt: 0, sessions: [], sessionId: null, prompt: "Task", pipeline: "pipeline",
    route: null, events: [], costs: [], steps: [],
  };
}

function Live() {
  useLiveUpdates();
  return null;
}

function page(id: string | null = null) {
  return createElement(QuestsPage, { route: { tab: "quests", id } });
}

function pages(...ids: (string | null)[]) {
  return createElement(Fragment, null, ...ids.map(page));
}

function setup(project: (q: QuestDetail) => object = (q) => q) {
  jest.useFakeTimers();
  environmentManager.setIsServer(() => false);
  Object.defineProperty(document, "visibilityState", visibility);
  document.documentElement.setAttribute("data-motion", "reduce");
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: 1000, retry: false, refetchOnWindowFocus: true } } });
  const paths: string[] = [];
  const quests = new Map([["one", quest("one", "Original quest")], ["two", quest("two", "Other quest")]]);
  setHttpClient(createApiClient(window.location.origin, async (input) => {
    const { pathname } = new URL(String(input));
    paths.push(pathname);
    if (pathname === "/api/quests") return Response.json([...quests.values()].map(project));
    if (pathname.endsWith("/timeline")) return Response.json({ transitions: [], costs: [] });
    if (pathname.endsWith("/forms")) return Response.json({ forms: [] });
    if (pathname.endsWith("/transcript")) return Response.json({ sessions: [] });
    const q = quests.get(pathname.split("/").at(-1) ?? "");
    return Response.json(q ? project(q) : []);
  }));
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  cleanup = () => { root.unmount(); client.clear(); host.remove(); };
  return {
    host, client, quests,
    count: (id?: string) => paths.filter((path) => path === (id ? `/api/quests/${id}` : "/api/quests")).length,
    render: (children: ReactNode, live = true) => {
      root.render(createElement(QueryClientProvider, { client }, live && createElement(Live), children));
    },
  };
}

function source() {
  const [stream] = Source.instances;
  if (!stream || stream.url !== "/api/events") throw new Error("Missing dashboard event stream");
  return stream;
}

function setupStore(store: Store, project: (q: QuestDetail) => object) {
  const cdc = new ChangeBroadcaster(store);
  const notices: Change[] = [];
  const unsubscribe = cdc.subscribe((changes) => {
    notices.push(...changes);
    source().send("change", JSON.stringify(changes));
  });
  const rig = setup(project);
  const unmount = cleanup;
  cleanup = () => { unsubscribe(); unmount(); store.close(); };
  return { ...rig, cdc, notices };
}

async function advance(ms: number) {
  await act(async () => { jest.advanceTimersByTime(ms); });
}

async function event(type: string, data?: string) {
  await act(async () => source().send(type, data));
}

function visibilityTo(state: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", { ...visibility, value: state });
  window.dispatchEvent(new window.Event("visibilitychange"));
}

test("a fresh board remounts after one second with rows, no busy state and no new request", async () => {
  const { host, render, count } = setup();
  await act(async () => render(page()));
  await advance(1);
  expect(count()).toBe(1);
  await act(async () => render(null));
  await advance(2000);
  await act(async () => render(page()));
  expect(host.querySelector('[data-nav-item="one"]')?.textContent).toContain("Original quest");
  expect(host.querySelector("[aria-busy]")).toBeNull();
  expect(count()).toBe(1);
});

test("list and detail refetch on return at the five-minute freshness boundary without dropping cached data", async () => {
  const { host, client, render, count } = setup();
  const observers = pages(null, "one");
  await act(async () => render(observers));
  await advance(1);
  const fetchedAt = client.getQueryState(["quests"])?.dataUpdatedAt;
  if (fetchedAt === undefined) throw new Error("Missing quest list fetch");
  await act(async () => render(null));
  await advance(fetchedAt + 299_999 - Date.now());
  await act(async () => render(observers));
  expect([count(), count("one")]).toEqual([1, 1]);
  await act(async () => render(null));
  await advance(1);
  act(() => render(observers));
  expect(host.querySelector('[data-nav-item="one"]')?.textContent).toContain("Original quest");
  expect(host.querySelector('[aria-label="Quest detail"] h2')?.textContent).toBe("Original quest");
  expect([count(), count("one")]).toEqual([2, 2]);
  await act(async () => {});
});

test("the palette shares the cached list without polling and the list is retained for ten inactive minutes", async () => {
  const { host, client, render, count } = setup();
  await act(async () => render(page()));
  await advance(1);
  await act(async () => render(null));
  await advance(2000);
  await act(async () => render(createElement(CommandPalette, { onClose: () => undefined, onPick: () => undefined })));
  const search = host.querySelector("dialog input");
  if (!search) throw new Error("Missing palette search");
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(search, "Original quest");
    search.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(host.textContent).toContain("Original quest");
  await advance(45_000);
  expect(count()).toBe(1);
  await act(async () => render(null));
  await advance(599_999);
  expect(client.getQueryData(["quests"])).toBeDefined();
  await advance(1);
  expect(client.getQueryData(["quests"])).toBeUndefined();
});

test("change refreshes only the affected quest detail and ready reconciles all active quest queries", async () => {
  const { host, quests, render, count } = setup();
  await act(async () => render(pages(null, "one", "two")));
  await advance(1);
  await event("ready");
  await advance(50);
  expect([count(), count("one"), count("two")]).toEqual([2, 2, 2]);
  quests.set("one", quest("one", "Changed quest"));
  await event("change", JSON.stringify([{ entity: "quests", entity_id: "one" }]));
  await advance(50);
  await advance(1);
  expect(host.querySelector('[data-nav-item="one"]')?.textContent).toContain("Changed quest");
  expect(host.querySelector('[aria-label="Quest detail"] h2')?.textContent).toBe("Changed quest");
  expect([count(), count("one"), count("two")]).toEqual([3, 3, 2]);
  await event("error");
  await event("ready");
  await advance(50);
  expect([count(), count("one"), count("two")]).toEqual([4, 4, 3]);
  expect(Source.instances).toHaveLength(1);
});

test("a fact-only daemon notice refreshes the visible board and affected detail while SSE is ready", async () => {
  const { host, quests, render, count } = setup();
  await act(async () => render(pages(null, "one", "two")));
  await advance(1);
  await event("ready");
  await advance(50);
  await advance(1);
  expect([count(), count("one"), count("two")]).toEqual([2, 2, 2]);
  const url = "https://example.test/changes/42";
  quests.set("one", { ...quest("one", "Original quest"), facts: { "pr.number": 42, "pr.url": url } });
  await event("change", JSON.stringify([{ seq: 1, entity: "quest_facts", entity_id: "one", op: "update", ts: Date.now(), questId: null }]));
  await advance(50);
  await advance(1);
  expect(isEventStreamReady()).toBe(true);
  expect(host.querySelector('[data-nav-item="one"]')?.textContent).toContain("PR #42");
  expect(host.querySelector('[aria-label="Quest detail"] a[target="_blank"]')?.getAttribute("href")).toBe(url);
  expect([count(), count("one"), count("two")]).toEqual([3, 3, 2]);
});

test.each([
  { outputKeys: [], entity: "quest_facts", op: "delete" },
  { outputKeys: ["pr.number"], entity: "step_outputs", op: "update" },
])("removing a displayed fact from $entity refreshes the ready board and affected detail", async ({ outputKeys, entity, op }) => {
  const store = new Store(":memory:", { outputKeys });
  store.quests.insert({ id: "one", repoId: null, title: "Original quest", prompt: "Task", pipeline: "pipeline", at: 1 });
  const url = "https://example.test/changes/42";
  store.facts.set("one", "pr.number", 42);
  store.facts.set("one", "pr.url", url);
  const { host, render, count, cdc, notices } = setupStore(store, (q) => ({ ...q, facts: store.facts.all(q.id) }));
  const boardRow = () => host.querySelector('[data-nav-item="one"]')?.textContent;
  const detailLink = () => [...host.querySelectorAll('[aria-label="Quest detail"] a')].find((link) => link.textContent === "Open PR");
  await act(async () => render(pages(null, "one", "two")));
  await advance(1);
  await event("ready");
  await advance(50);
  await advance(1);
  expect([count(), count("one"), count("two")]).toEqual([2, 2, 2]);
  expect(boardRow()).toContain("PR #42");
  expect(detailLink()?.getAttribute("href")).toBe(url);
  store.facts.remove("one", "pr.number");
  await act(async () => cdc.tick());
  await advance(50);
  await advance(1);
  expect(isEventStreamReady()).toBe(true);
  expect(boardRow()).toContain("Original quest");
  expect(boardRow()).not.toContain("PR #42");
  expect(detailLink()).toBeUndefined();
  expect(notices).toEqual([expect.objectContaining({ entity, entity_id: "one", op })]);
  expect([count(), count("one"), count("two")]).toEqual([3, 3, 2]);
});

test("a status hint alone updates the board lane and affected detail while SSE is ready", async () => {
  const store = new Store(":memory:");
  store.quests.insert({ id: "one", repoId: null, title: "Original quest", prompt: "Task", pipeline: "pipeline", at: 1 });
  const { host, render, count, cdc, notices } = setupStore(store, (q) => q.id === "one" ? { ...q, ...displayOf(store, q.id) } : q);
  const card = () => host.querySelector('[data-nav-item="one"]');
  const detailStatus = () => host.querySelector('[aria-label="Quest detail"] header span')?.textContent;
  await act(async () => render(pages(null, "one", "two")));
  await advance(1);
  await event("ready");
  await advance(50);
  await advance(1);
  expect([count(), count("one"), count("two")]).toEqual([2, 2, 2]);
  expect(card()?.closest("section")?.getAttribute("aria-label")).toBe("Hunting");
  expect(card()?.textContent).toContain("idle");
  expect(detailStatus()).toBe("idle");
  store.stepState.setHint("one", { status: "review_requested", lane: "needs_you" });
  await act(async () => cdc.tick());
  await advance(50);
  await advance(1);
  expect(isEventStreamReady()).toBe(true);
  expect(notices).toEqual([expect.objectContaining({ entity: "step_state", entity_id: "one", questId: null, op: "insert" })]);
  expect(card()?.closest("section")?.getAttribute("aria-label")).toBe("Penalty zone");
  expect(card()?.textContent).toContain("review requested");
  expect(detailStatus()).toBe("review requested");
  expect([count(), count("one"), count("two")]).toEqual([3, 3, 2]);
});

test("an ownerless cost notice updates visible costs and absorbs narrower invalidations in the same batch", async () => {
  const { host, quests, render, count } = setup();
  await act(async () => render(pages(null, "one", "two")));
  await advance(1);
  await event("ready");
  await advance(50);
  expect([count(), count("one"), count("two")]).toEqual([2, 2, 2]);
  quests.set("one", { ...quest("one", "Original quest"), costUsd: 1.25 });
  await event("change", JSON.stringify([{ seq: 1, entity: "quest_facts", entity_id: "one", op: "update", ts: Date.now(), questId: null }]));
  await event("change", JSON.stringify([{ seq: 2, entity: "costs", entity_id: "cost-row", op: "insert", ts: Date.now(), questId: null }]));
  await advance(50);
  await advance(1);
  expect(host.querySelector('[data-nav-item="one"] [title="$1.25"]')?.textContent).toBe("$1.25");
  expect(host.querySelector('[aria-label="Quest detail"]')?.textContent).toContain("$1.25");
  expect([count(), count("one"), count("two")]).toEqual([3, 3, 3]);
});

test("ready marks inactive quests stale while cached rows and same-quest details remain immediately usable", async () => {
  const { host, client, render, count } = setup();
  await act(async () => render(pages(null, "one")));
  await advance(1);
  await act(async () => render(null));
  await event("ready");
  await advance(50);
  expect([count(), count("one")]).toEqual([1, 1]);
  expect(client.getQueryState(["quests"])?.isInvalidated).toBe(true);
  expect(client.getQueryState(["quest", "one"])?.isInvalidated).toBe(true);
  act(() => render(pages(null, "one")));
  expect(host.querySelector('[data-nav-item="one"]')?.textContent).toContain("Original quest");
  expect(host.querySelector('[aria-label="Quest board"]')?.parentElement?.hasAttribute("aria-busy")).toBe(false);
  expect(host.querySelector('[aria-label="Quest detail"] h2')?.textContent).toBe("Original quest");
  await advance(1);
  expect([count(), count("one")]).toEqual([2, 2]);
});

test("navigating to a cold quest never carries over the previous quest's actions", async () => {
  const { host, render, count } = setup((q) => q.id === "one"
    ? { ...q, status: "idle", lane: "working", stage: "queued", activity: "idle" }
    : q);
  await act(async () => render(page("one")));
  await advance(1);
  expect(host.querySelector('button[aria-label="Stop"]')).not.toBeNull();
  act(() => render(page("two")));
  expect(host.querySelector('button[aria-label="Stop"]')).toBeNull();
  expect(host.textContent).not.toContain("Original quest");
  await act(async () => {});
  await advance(1);
  expect(host.querySelector('[aria-label="Quest detail"] h2')?.textContent).toBe("Other quest");
  expect([count("one"), count("two")]).toEqual([1, 1]);
});

test("list and detail poll every 45 seconds only when visible and awaiting a ready stream", async () => {
  const { render, count } = setup();
  const observers = pages(null, "one");
  await act(async () => render(observers));
  await event("open");
  expect(isEventStreamReady()).toBe(false);
  await advance(44_999);
  expect([count(), count("one")]).toEqual([1, 1]);
  await advance(1);
  expect([count(), count("one")]).toEqual([2, 2]);
  await advance(45_000);
  expect([count(), count("one")]).toEqual([3, 3]);
  await act(async () => visibilityTo("hidden"));
  await advance(45_000);
  expect([count(), count("one")]).toEqual([3, 3]);
  await act(async () => visibilityTo("visible"));
  await event("ready");
  await advance(50);
  expect([count(), count("one")]).toEqual([4, 4]);
  await advance(45_000);
  expect([count(), count("one")]).toEqual([4, 4]);
  await event("error");
  await advance(44_999);
  expect([count(), count("one")]).toEqual([4, 4]);
  await advance(1);
  expect([count(), count("one")]).toEqual([5, 5]);
  await event("ready");
  await advance(50);
  const stream = source();
  expect(isEventStreamReady()).toBe(true);
  await act(async () => render(observers, false));
  expect(stream.closed).toBe(true);
  expect(isEventStreamReady()).toBe(false);
  await event("ready");
  expect(isEventStreamReady()).toBe(false);
  await advance(45_000);
  expect([count(), count("one")]).toEqual([7, 7]);
  await act(async () => render(null, false));
  await advance(90_000);
  expect([count(), count("one")]).toEqual([7, 7]);
  expect(Source.instances).toHaveLength(1);
});
