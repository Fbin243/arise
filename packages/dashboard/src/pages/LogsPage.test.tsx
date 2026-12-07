import { afterAll, afterEach, expect, test } from "bun:test";
import { createApiClient, type Fetcher } from "@arise/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Window } from "happy-dom";
import { act } from "react";
import { setHttpClient } from "../api";
import { LogsPage } from "./LogsPage";

const window = new Window({ url: "http://logs.test" });

class Source extends window.EventTarget {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 2;
  static instances: Source[] = [];
  readyState = Source.CONNECTING;

  constructor(readonly url: string) { super(); Source.instances.push(this); }
  close() { this.readyState = Source.CLOSED; }
  ready(cursor: string) {
    this.readyState = Source.OPEN;
    this.dispatchEvent(new window.MessageEvent("ready", { lastEventId: cursor }));
  }
  error(readyState: number) {
    this.readyState = readyState;
    this.dispatchEvent(new window.Event("error"));
  }
  log(id: number) {
    this.dispatchEvent(new window.MessageEvent("log", { data: JSON.stringify(entry(id)) }));
  }
}

function entry(id: number) {
  return { id: String(id), ts: id, level: "info", msg: `Entry ${String(id)}`, fields: {} };
}

const originals = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  window, document: window.document, Node: window.Node, Element: window.Element, HTMLElement: window.HTMLElement,
  HTMLInputElement: window.HTMLInputElement, HTMLButtonElement: window.HTMLButtonElement,
  MutationObserver: window.MutationObserver, ResizeObserver: window.ResizeObserver,
  Event: window.Event, MessageEvent: window.MessageEvent, EventSource: Source, IS_REACT_ACT_ENVIRONMENT: true,
})) {
  originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}
const { createRoot } = await import("react-dom/client");
let cleanup = () => undefined;
afterEach(async () => {
  await act(async () => cleanup());
  Source.instances = [];
});
afterAll(async () => {
  for (const [key, descriptor] of originals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  await window.happyDOM.close();
});

async function render(fetchLogs: Fetcher) {
  document.documentElement.setAttribute("data-motion", "reduce");
  window.localStorage.setItem("arise.pageSize", "25");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  setHttpClient(createApiClient("http://logs.test", fetchLogs));
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  cleanup = () => { root.unmount(); client.clear(); container.remove(); };
  await act(async () => root.render(<QueryClientProvider client={client}><LogsPage /></QueryClientProvider>));
  await settle();
  return container;
}

async function settle() {
  await act(async () => { await Bun.sleep(20); });
}

function required<T extends Element>(root: ParentNode, selector: string): T {
  const element = root.querySelector<T>(selector);
  if (!element) throw new Error(`Missing ${selector}`);
  return element;
}

function latestSource() {
  const source = Source.instances.at(-1);
  if (!source) throw new Error("Missing log source");
  return source;
}

function jumpToLatest(container: ParentNode) {
  const button = [...container.querySelectorAll("button")].find((candidate) => candidate.textContent === "Jump to latest");
  if (!button) throw new Error("Missing Jump to latest");
  button.click();
}

test("log delivery reconnects without resetting the selected Live mode, search, or older rows", async () => {
  const container = await render(async () => Response.json({ entries: Array.from({ length: 60 }, (_, index) => entry(index + 1)), cursor: "60" }));
  const source = latestSource();
  const status = required(container, '[role="status"]');
  const live = required<HTMLInputElement>(container, 'input[value="live"]');
  const log = required(container, '[role="log"]');
  const search = required<HTMLInputElement>(container, 'input[aria-label="Search logs"]');
  expect(status.textContent).toBe("Connecting…");
  expect(status.getAttribute("aria-live")).toBe("polite");
  await act(async () => source.ready("61"));
  expect(status.textContent).toBe("Live delivery active");
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(search, "Entry");
    search.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => required<HTMLElement>(container, '[aria-label="Previous page"]').click());
  const history = log.textContent;
  expect(history).toContain("Entry 26");
  await act(async () => source.error(Source.CONNECTING));
  expect(status.textContent).toBe("Reconnecting…");
  expect(log.textContent).toBe(history);
  expect(search.value).toBe("Entry");
  expect(live.checked).toBe(true);
  expect(Source.instances).toEqual([source]);
  await act(async () => window.dispatchEvent(new window.Event("offline")));
  expect(status.textContent).toBe("Offline");
  await act(async () => source.error(Source.CONNECTING));
  expect(status.textContent).toBe("Offline");
  await act(async () => window.dispatchEvent(new window.Event("online")));
  expect(status.textContent).toBe("Reconnecting…");
  expect(Source.instances).toEqual([source]);
  await act(async () => source.ready("62"));
  expect(status.textContent).toBe("Live delivery active");
  await act(async () => source.log(63));
  await settle();
  expect(log.textContent).toBe(history);
  await act(async () => jumpToLatest(container));
  expect(log.textContent).toContain("Entry 63");
  expect(search.value).toBe("Entry");
  expect(Source.instances).toEqual([source]);
  await act(async () => source.error(Source.CLOSED));
  expect(status.textContent).toBe("Disconnected");
  expect(live.checked).toBe(true);
});

test("changing level waits for its snapshot and pause ignores obsolete stream callbacks", async () => {
  const pending = Promise.withResolvers<Response>();
  const container = await render(async (input) => {
    if (new URL(String(input)).searchParams.get("level") === "warn") return pending.promise;
    return Response.json({ entries: [], cursor: "10" });
  });
  const original = latestSource();
  const status = required(container, '[role="status"]');
  expect(container.textContent).toContain("No log entries");
  await act(async () => original.ready("11"));
  expect(status.textContent).toBe("Live delivery active");
  await act(async () => required<HTMLButtonElement>(container, '[aria-label="Min level"]').click());
  await act(async () => [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((option) => option.textContent?.endsWith("warn"))?.click());
  expect(status.textContent).toBe("Connecting…");
  expect(original.readyState).toBe(Source.CLOSED);
  await act(async () => { original.ready("obsolete"); original.error(Source.CLOSED); original.log(12); });
  expect(status.textContent).toBe("Connecting…");
  expect(container.textContent).toContain("No log entries");
  pending.resolve(Response.json({ entries: [], cursor: "20" }));
  await settle();
  const filtered = latestSource();
  expect(filtered.url).toBe("/api/logs/stream?level=warn&cursor=20");
  await act(async () => filtered.ready("21"));
  await act(async () => required<HTMLInputElement>(container, 'input[value="paused"]').click());
  await act(async () => { filtered.ready("obsolete"); filtered.error(Source.CLOSED); filtered.log(22); });
  expect(required(container, '[role="status"]').textContent).toBe("Paused");
  expect(container.textContent).toContain("No log entries");
  await act(async () => required<HTMLInputElement>(container, 'input[value="live"]').click());
  expect(latestSource().url).toBe("/api/logs/stream?level=warn&cursor=21");
  expect(required(container, '[role="status"]').textContent).toBe("Connecting…");
});

test("browser offline without a source error requires a new ready while preserving older logs", async () => {
  const container = await render(async () => Response.json({ entries: Array.from({ length: 60 }, (_, index) => entry(index + 1)), cursor: "60" }));
  const source = latestSource();
  const status = required(container, '[role="status"]');
  const live = required<HTMLInputElement>(container, 'input[value="live"]');
  const log = required(container, '[role="log"]');
  await act(async () => source.ready("61"));
  await act(async () => required<HTMLElement>(container, '[aria-label="Previous page"]').click());
  const history = log.textContent;
  await act(async () => window.dispatchEvent(new window.Event("offline")));
  expect(status.textContent).toBe("Offline");
  expect(live.checked).toBe(true);
  expect(log.textContent).toBe(history);
  expect(source.readyState).toBe(Source.OPEN);
  await act(async () => source.ready("62"));
  expect(status.textContent).toBe("Offline");
  await act(async () => window.dispatchEvent(new window.Event("online")));
  expect(source.readyState).toBe(Source.CLOSED);
  const replacement = latestSource();
  expect(replacement.url).toBe("/api/logs/stream?level=info&cursor=62");
  expect(status.textContent).toBe("Reconnecting…");
  await act(async () => source.ready("obsolete"));
  expect(status.textContent).toBe("Reconnecting…");
  await act(async () => { replacement.ready("63"); replacement.log(64); });
  await settle();
  expect(status.textContent).toBe("Live delivery active");
  expect(live.checked).toBe(true);
  expect(log.textContent).toBe(history);
  await act(async () => required<HTMLElement>(container, '[aria-label="Next page"]').click());
  expect(log.textContent).toContain("Entry 60");
  expect(log.textContent).not.toContain("Entry 64");
  await act(async () => jumpToLatest(container));
  expect(log.textContent).toContain("Entry 64");
  expect(Source.instances).toEqual([source, replacement]);
});
