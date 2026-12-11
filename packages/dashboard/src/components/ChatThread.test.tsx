import { afterAll, expect, test } from "bun:test";
import { createApiClient } from "@arise/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Window } from "happy-dom";
import { act } from "react";
import { type ChatMessage, type ChatSession, setHttpClient, type TranscriptSession } from "../api";
import { quest } from "../pages/quest-detail-fixture";
import { iconTarget } from "../tooltip";
import { ChatThread } from "./ChatThread";
import { QuestArise } from "./QuestArise";

const window = new Window({ url: "http://chat-thread.test" });
const observed = new Map<Element, ResizeMock>();
class ResizeMock {
  constructor(private readonly callback: ResizeObserverCallback) {}
  observe(element: Element) { observed.set(element, this); }
  unobserve(element: Element) { observed.delete(element); }
  disconnect() {
    for (const [element, observer] of observed) {
      if (observer === this) this.unobserve(element);
    }
  }
  notify() { this.callback([], this); }
}

Object.defineProperty(window, "ResizeObserver", { value: ResizeMock });
const previous = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  window, document: window.document, navigator: window.navigator, Element: window.Element, HTMLElement: window.HTMLElement,
  HTMLTextAreaElement: window.HTMLTextAreaElement, MouseEvent: window.MouseEvent, IS_REACT_ACT_ENVIRONMENT: true,
})) {
  previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}
const { createRoot } = await import("react-dom/client");
afterAll(async () => {
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  await window.happyDOM.close();
});

const chat: ChatSession = {
  id: "c", agent: "arise", title: "Quest chat", questId: quest.id, origin: "test", status: "working",
  sessionId: "s", queued: 0, costUsd: 0, preview: null, createdAt: 0, updatedAt: 0, closedAt: null,
};
const message = (id: number): ChatMessage => ({
  id, chatId: chat.id, role: "user", text: `Message ${id}`, files: [], costUsd: 0, tokens: 0, createdAt: id,
});
const messages = Array.from({ length: 99 }, (_, index) => message(index + 1));
const session: TranscriptSession = {
  sessionId: "s", agent: "arise", title: "", created: 1000, cost: 0,
  entries: [{ kind: "text", ts: 1000, text: "Short reply", truncated: false }],
};

function required<T extends Element>(host: Element, selector: string): T {
  const node = host.querySelector<T>(selector);
  if (!node) throw new Error(`Missing ${selector}`);
  return node;
}

function layout(viewport: HTMLElement) {
  let height = 1000;
  let top = 0;
  const clientHeight = 200;
  Object.defineProperties(viewport, {
    clientHeight: { get: () => clientHeight },
    scrollHeight: { get: () => height },
    scrollTop: { get: () => top, set: (value: number) => { top = Math.max(0, Math.min(value, height - clientHeight)); } },
  });
  const scroll = async (to: number, target = viewport) => {
    await act(async () => {
      target.scrollTop = to;
      const event = document.createEvent("Event");
      event.initEvent("scroll", false, false);
      target.dispatchEvent(event);
    });
  };
  const resize = async (to: number) => {
    height = to;
    await act(async () => {
      const observers = new Set([...observed].filter(([element]) => element !== viewport && viewport.contains(element)).map(([, observer]) => observer));
      for (const observer of observers) observer.notify();
    });
  };
  const grow = (to: number) => { height = to; };
  return { scroll, resize, grow };
}

async function mount(questTab = true) {
  setHttpClient(createApiClient("http://chat-thread.test", async () => Response.json({ items: [] })));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(["chats", quest.id], { items: [chat] });
  client.setQueryData(["chat", chat.id], { chat, messages });
  client.setQueryData(["chat-transcript", chat.id], { sessions: [session] });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<QueryClientProvider client={client}>
    {questTab ? <QuestArise quest={quest} active /> : <ChatThread id={chat.id} />}
  </QueryClientProvider>));
  const list = required<HTMLOListElement>(host, 'ol[aria-label="Conversation messages"]');
  const viewport = list.closest<HTMLElement>(".overflow-y-auto");
  if (!viewport) throw new Error("Missing conversation viewport");
  const update = async (key: string, data: unknown) => {
    await act(async () => {
      client.setQueryData([key, chat.id], data);
      await Bun.sleep(10);
    });
  };
  return {
    host, list, viewport, ...layout(viewport),
    append: () => update("chat", { chat, messages: [...messages, message(100)] }),
    growReply: () => update("chat-transcript", { sessions: [{ ...session, entries: [
      { kind: "text", ts: 1000, text: "Expanded reply\n\n".repeat(80), truncated: false },
    ] }] }),
    jump: () => host.querySelector<HTMLButtonElement>('button[aria-label="Jump to latest"]'),
    close: async () => { await act(async () => root.unmount()); client.clear(); host.remove(); },
  };
}

test("quest Arise chat settles at the end and follows appended messages and same-turn transcript growth", async () => {
  const view = await mount();
  try {
    await view.resize(1000);
    expect(view.viewport.scrollTop).toBe(800);
    await view.append();
    await view.resize(1100);
    expect(view.list.textContent).toContain("Message 100");
    expect(view.viewport.scrollTop).toBe(900);
    const count = view.list.children.length;
    await view.growReply();
    await view.resize(1600);
    expect(view.list.children).toHaveLength(count);
    expect(view.list.textContent).toContain("Expanded reply");
    expect(view.viewport.scrollTop).toBe(1400);
    expect(view.jump()).toBeNull();
  } finally {
    await view.close();
  }
});

test("quest Arise keeps older history in place until the reader scrolls back near the end", async () => {
  const view = await mount();
  try {
    await view.resize(1000);
    await view.scroll(240);
    const composer = required<HTMLTextAreaElement>(view.host, 'textarea[aria-label="Message arise"]');
    composer.focus();
    await view.resize(1100);
    await view.append();
    await view.growReply();
    await view.resize(1600);
    expect(view.viewport.scrollTop).toBe(240);
    expect(document.activeElement).toBe(composer);
    expect(view.jump()).not.toBeNull();
    await view.scroll(1380);
    expect(view.jump()).toBeNull();
    await view.resize(1700);
    expect(view.viewport.scrollTop).toBe(1500);
  } finally {
    await view.close();
  }
});

test("the active slash menu preserves detached history and stays open when streamed growth follows the tail again", async () => {
  const view = await mount();
  try {
    await view.resize(1000);
    const composer = required<HTMLTextAreaElement>(view.host, 'textarea[aria-label="Message arise"]');
    await act(async () => {
      composer.focus();
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set?.call(composer, "/");
      const input = document.createEvent("Event");
      input.initEvent("input", true, false);
      composer.dispatchEvent(input);
    });
    const menu = required<HTMLElement>(view.host, '[role="listbox"][aria-label="Arise chat commands"]');
    expect(menu.querySelectorAll('[role="option"]')).toHaveLength(3);
    await view.scroll(240);
    await view.growReply();
    await view.resize(1600);
    expect(view.viewport.scrollTop).toBe(240);
    expect(document.activeElement).toBe(composer);
    expect(menu.isConnected).toBe(true);
    const jump = required<HTMLButtonElement>(view.host, 'button[aria-label="Jump to latest"]');
    await act(async () => {
      const press = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
      jump.dispatchEvent(press);
      expect(press.defaultPrevented).toBe(true);
      jump.click();
    });
    expect(view.viewport.scrollTop).toBe(1400);
    await view.resize(1750);
    expect(view.viewport.scrollTop).toBe(1550);
    expect(view.jump()).toBeNull();
    expect(document.activeElement).toBe(composer);
    expect(menu.isConnected).toBe(true);
  } finally {
    await view.close();
  }
});

test("the quest Arise jump button displays only an arrow and resumes following without scrolling other surfaces", async () => {
  const view = await mount();
  try {
    await view.resize(1000);
    const nested = required<HTMLElement>(view.list, "[data-chat-turn]");
    view.host.scrollTop = 20;
    await view.scroll(35, nested);
    expect(view.jump()).toBeNull();
    await view.scroll(300);
    const jump = required<HTMLButtonElement>(view.host, 'button[aria-label="Jump to latest"]');
    expect(jump.textContent).toBe("");
    expect(jump.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    expect(iconTarget(jump)).toBeNull();
    expect(jump.tabIndex).toBe(0);
    jump.focus();
    await act(async () => jump.click());
    expect(document.activeElement).toBe(view.viewport);
    expect(view.viewport.scrollTop).toBe(800);
    expect(view.host.scrollTop).toBe(20);
    expect(nested.scrollTop).toBe(35);
    expect(view.jump()).toBeNull();
    await view.resize(1200);
    expect(view.viewport.scrollTop).toBe(1000);
    expect(view.viewport.parentElement?.classList.contains("overflow-y-auto")).toBe(false);
  } finally {
    await view.close();
  }
  expect(observed.size).toBe(0);
});

test("chat log turns clip to the panel width instead of scrolling rows past its background", async () => {
  const view = await mount();
  try {
    const turn = required<HTMLElement>(view.list, "[data-chat-turn]");
    const style = turn.className.split(" ");
    expect(style).toEqual(expect.arrayContaining(["min-w-0", "overflow-hidden"]));
    expect(style).not.toContain("overflow-x-auto");
    expect(style).not.toContain("chat-log-turn");
  } finally {
    await view.close();
  }
});

test("standalone chat still jumps on message count changes", async () => {
  const view = await mount(false);
  try {
    await view.scroll(200);
    await view.resize(1100);
    expect(view.viewport.scrollTop).toBe(200);
    await view.append();
    expect(view.viewport.scrollTop).toBe(900);
    expect(view.jump()).toBeNull();
  } finally {
    await view.close();
  }
});

function chatServer(total: number) {
  const history = Array.from({ length: total }, (_, index) => message(index + 1));
  const requests: string[] = [];
  let onOlder = () => {};
  const failures = { older: 0 };
  const fetcher = async (input: RequestInfo | URL) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.pathname.endsWith("/transcript")) return Response.json({ sessions: [] });
    if (!url.pathname.startsWith("/api/chats/")) return Response.json({ items: [] });
    requests.push(url.search);
    const before = Number(url.searchParams.get("before") ?? Number.POSITIVE_INFINITY);
    const limit = Number(url.searchParams.get("limit") ?? 100);
    if (url.searchParams.has("before") && failures.older > 0) {
      failures.older -= 1;
      return Response.json({ error: "history unavailable" }, { status: 502 });
    }
    if (url.searchParams.has("before")) onOlder();
    return Response.json({ chat: { ...chat, status: "idle" }, messages: history.filter((m) => m.id < before).slice(-limit) });
  };
  return { history, requests, failures, fetcher, older: (callback: () => void) => { onOlder = callback; } };
}

async function mountPaged(total: number, followWhilePinned = true) {
  const server = chatServer(total);
  setHttpClient(createApiClient("http://chat-thread.test", server.fetcher));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<QueryClientProvider client={client}><ChatThread id={chat.id} followWhilePinned={followWhilePinned} /></QueryClientProvider>));
  await act(async () => { await Bun.sleep(20); });
  const list = required<HTMLOListElement>(host, 'ol[aria-label="Conversation messages"]');
  const viewport = list.closest<HTMLElement>(".overflow-y-auto");
  if (!viewport) throw new Error("Missing conversation viewport");
  const settle = () => act(async () => { await Bun.sleep(20); });
  return {
    server, client, host, list, viewport, settle, ...layout(viewport),
    close: async () => { await act(async () => root.unmount()); client.clear(); host.remove(); },
  };
}

test("a 10,000 message chat renders only the latest page and loads older pages on scroll without moving the reader", async () => {
  const view = await mountPaged(10_000);
  try {
    expect(view.list.children).toHaveLength(40);
    expect(view.list.firstElementChild?.textContent).toContain("Message 9961");
    expect(view.list.lastElementChild?.textContent).toContain("Message 10000");
    expect(view.server.requests).toEqual(["?limit=40"]);
    await view.resize(1000);
    expect(view.viewport.scrollTop).toBe(800);
    await view.scroll(500);
    expect(view.server.requests).toHaveLength(1);
    view.server.older(() => view.grow(2000));
    await view.scroll(60);
    await view.settle();
    expect(view.server.requests).toEqual(["?limit=40", "?before=9961&limit=40"]);
    expect(view.list.children).toHaveLength(80);
    expect(view.list.firstElementChild?.textContent).toContain("Message 9921");
    expect(view.viewport.scrollTop).toBe(1060);
    expect(view.host.querySelector('[role="status"][aria-label="Loading older messages"]')).toBeNull();
    expect(view.host.textContent).toContain("Load older messages");
    view.server.history.push(message(10_001));
    await act(async () => {
      await view.client.invalidateQueries({ queryKey: ["chat", chat.id] });
      await Bun.sleep(20);
    });
    expect(view.list.children).toHaveLength(81);
    expect(view.list.lastElementChild?.textContent).toContain("Message 10001");
    expect(view.viewport.scrollTop).toBe(1060);
  } finally {
    await view.close();
  }
});

test("older history stops at the start of the conversation", async () => {
  const view = await mountPaged(50, false);
  try {
    expect(view.list.children).toHaveLength(40);
    view.server.older(() => view.grow(1300));
    await view.scroll(10);
    await view.settle();
    expect(view.list.children).toHaveLength(50);
    expect(view.viewport.scrollTop).toBe(310);
    expect(view.host.textContent).toContain("Start of conversation");
    expect(view.host.textContent).not.toContain("Load older messages");
    await view.scroll(0);
    await view.settle();
    expect(view.server.requests).toEqual(["?limit=40", "?before=11&limit=40"]);
  } finally {
    await view.close();
  }
});

test("a short chat shows neither a load control nor a start marker", async () => {
  const view = await mountPaged(3);
  try {
    expect(view.list.children).toHaveLength(3);
    expect(view.host.textContent).not.toContain("Load older messages");
    expect(view.host.textContent).not.toContain("Start of conversation");
  } finally {
    await view.close();
  }
});

test("a failed older page waits for an explicit retry instead of refetching on every scroll", async () => {
  const view = await mountPaged(100, false);
  try {
    view.server.failures.older = 1;
    await view.scroll(10);
    await view.settle();
    expect(required<HTMLElement>(view.host, '[role="alert"]').textContent).toContain("history unavailable");
    await view.scroll(5);
    await view.settle();
    expect(view.server.requests).toHaveLength(2);
    const retry = [...view.host.querySelectorAll("button")].find((button) => button.textContent === "Load older messages");
    if (!retry) throw new Error("Missing retry");
    view.server.older(() => view.grow(4000));
    await act(async () => { retry.click(); await Bun.sleep(20); });
    expect(view.list.children).toHaveLength(80);
    expect(view.host.querySelector('[role="alert"]')).toBeNull();
  } finally {
    await view.close();
  }
});

test("a page that leaves the reader near the top loads the next one without another scroll", async () => {
  const view = await mountPaged(130, false);
  try {
    await view.scroll(10);
    await view.settle();
    await view.settle();
    expect(view.list.children).toHaveLength(130);
    expect(view.server.requests).toEqual(["?limit=40", "?before=91&limit=40", "?before=51&limit=40", "?before=11&limit=40"]);
    expect(view.host.textContent).toContain("Start of conversation");
  } finally {
    await view.close();
  }
});

test("a new message does not reopen the previous run's collapsed logs before the new run appears", async () => {
  setHttpClient(createApiClient("http://chat-thread.test", async () => Response.json({ items: [] })));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const idle: ChatSession = { ...chat, status: "idle" };
  client.setQueryData(["chat", chat.id], { chat: idle, messages: [message(1)] });
  client.setQueryData(["chat-transcript", chat.id], { sessions: [session] });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<QueryClientProvider client={client}><ChatThread id={chat.id} /></QueryClientProvider>));
  try {
    const details = required<HTMLDetailsElement>(host, "[data-chat-turn] details");
    expect(details.open).toBe(false);
    await act(async () => {
      client.setQueryData(["chat", chat.id], { chat, messages: [message(1), message(2000)] });
      await Bun.sleep(10);
    });
    expect(host.textContent).toContain("Message 2000");
    expect(required<HTMLDetailsElement>(host, "[data-chat-turn] details").open).toBe(false);
    expect(host.querySelector("[data-chat-turn] [data-log-running]")).toBeNull();
    await act(async () => {
      client.setQueryData(["chat-transcript", chat.id], { sessions: [{ ...session, entries: [
        ...session.entries, { kind: "prompt", ts: 2001, text: "Message 2000", truncated: false },
      ] }] });
      await Bun.sleep(10);
    });
    const turns = [...host.querySelectorAll("[data-chat-turn]")].map((turn) => turn.querySelector("details")?.open);
    expect(turns).toEqual([false, true]);
  } finally {
    await act(async () => root.unmount());
    client.clear();
    host.remove();
  }
});
