import { afterAll, expect, test } from "bun:test";
import { createApiClient } from "@arise/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Window } from "happy-dom";
import { act } from "react";
import { setHttpClient, type ChatSession } from "../api";
import type { Route } from "../router";
import { AriseChat } from "./AriseChat";

const window = new Window({ url: "http://quest-chat.test/#/quests/q" });
const previous = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  window, document: window.document, navigator: window.navigator, HTMLElement: window.HTMLElement,
  HTMLTextAreaElement: window.HTMLTextAreaElement, ResizeObserver: window.ResizeObserver, Event: window.Event, IS_REACT_ACT_ENVIRONMENT: true,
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

function session(id: string, agent = "arise", questId: string | null = "q"): ChatSession {
  return {
    id, agent, questId, title: id, origin: "user", status: "idle", sessionId: null,
    queued: 0, costUsd: 0, preview: null, createdAt: 1, updatedAt: 1, closedAt: null,
  };
}

async function write(text: string) {
  const area = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message Arise"]');
  if (!area) throw new Error("Missing Arise composer");
  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set;
  await act(async () => {
    setter?.call(area, text);
    area.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return area;
}

async function mount(tab: Route["tab"] = "quests", sessions: ChatSession[] = [], response?: Promise<Response>) {
  const calls: string[] = [];
  const posts: unknown[] = [];
  setHttpClient(createApiClient("http://quest-chat.test", async (input, init) => {
    const request = new Request(input, init);
    const path = new URL(request.url).pathname;
    calls.push(path);
    if (request.method === "POST" && path === "/api/chats") {
      posts.push(await request.json());
      if (response) return response;
      return Response.json({ id: "new-chat", agent: "arise", questId: tab === "quests" ? "q" : null });
    }
    const controlled = sessions.find((item) => path === `/api/chats/${item.id}/interrupt` || path === `/api/chats/${item.id}/stop`);
    if (request.method === "POST" && controlled) {
      return Response.json({ ...controlled, status: path.endsWith("/stop") ? "closed" : controlled.status });
    }
    const current = sessions.find((item) => path === `/api/chats/${item.id}`);
    return Response.json(current ? { chat: current, messages: [] } : { items: sessions });
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const render = async (route: Route) => {
    await act(async () => root.render(<QueryClientProvider client={client}><AriseChat route={route} /></QueryClientProvider>));
  };
  await render({ tab, id: tab === "quests" ? "q" : null });
  const click = async (selector: string) => {
    const button = [...document.querySelectorAll<HTMLButtonElement>("button")].find((item) => item.matches(selector) || item.textContent === selector);
    if (!button) throw new Error(`Missing ${selector}`);
    await act(async () => { button.click(); await Bun.sleep(20); });
  };
  const dialog = () => document.querySelector<HTMLElement>('[role="dialog"][aria-label="Quest chat"]');
  const refresh = async () => { await act(async () => { await client.invalidateQueries({ queryKey: ["chats"] }); }); };
  return { calls, posts, click, dialog, render, refresh, close: async () => { await act(async () => root.unmount()); client.clear(); host.remove(); } };
}

test("the global bubble opens only Arise and never polls direct agent chat", async () => {
  const t = await mount();
  try {
    expect(t.dialog()?.hidden).toBe(true);
    expect(t.calls).toHaveLength(0);
    await t.click('[aria-label="Open Arise chat"]');
    expect(t.dialog()?.hidden).toBe(false);
    expect(document.querySelector('[aria-label="Resize quest chat"]')).not.toBeNull();
    await t.click('[aria-label="Maximize quest chat"]');
    expect(t.dialog()?.style.width).toBe("calc(100vw - 2.5rem)");
    await t.click('[aria-label="Restore chat size"]');
    expect(t.dialog()?.style.width).toBe("");
    expect(t.calls).not.toContain("/api/quests/q/chat");
    expect(document.querySelector('[aria-label="Chat mode"]')).toBeNull();
    expect(t.calls.at(-1)).toBe("/api/chats");
    expect(document.body.textContent).toContain("Ask Arise about this quest");
    await t.click('[aria-label="Close Arise chat"]');
    expect(t.dialog()?.hidden).toBe(true);
    expect(document.querySelector('[aria-label="Close Arise chat"]')).toBeNull();
  } finally {
    await t.close();
  }
});

test("the global bubble preserves main slash commands without sending them as agent messages", async () => {
  const t = await mount("quests", [session("arise-quest")]);
  const submit = async (text: string) => {
    const area = await write(text);
    await act(async () => area.closest("form")?.requestSubmit());
  };
  try {
    await t.click('[aria-label="Open Arise chat"]');
    await submit("/help");
    expect(document.body.textContent).toContain("/interrupt");
    expect(t.posts).toEqual([]);
    await submit("/interrupt");
    expect(t.calls.filter((path) => path === "/api/chats/arise-quest/interrupt")).toHaveLength(1);
    expect(document.body.textContent).toContain("The session stays open.");
    await submit("/stop");
    expect(t.calls.filter((path) => path === "/api/chats/arise-quest/stop")).toHaveLength(1);
    expect(document.body.textContent).toContain("Arise chat session closed.");
    expect(t.posts).toEqual([]);
    expect(t.calls.some((path) => path.endsWith("/messages"))).toBe(false);
  } finally {
    await t.close();
  }
});

test("the keymap request opens and focuses Arise without toggling or losing a draft", async () => {
  const t = await mount("settings");
  try {
    const open = async () => act(async () => { document.dispatchEvent(new Event("arise:open-chat")); });
    await open();
    expect(t.dialog()?.hidden).toBe(false);
    const area = await write("keep my draft");
    expect(document.activeElement).toBe(area);
    await t.click('[aria-label="Collapse conversations"]');
    await open();
    expect(document.activeElement).toBe(area);
    expect(area.value).toBe("keep my draft");
    expect(t.dialog()?.hidden).toBe(false);
    await t.click('[aria-label="Close Arise chat"]');
    await open();
    expect(document.activeElement).toBe(area);
    expect(area.value).toBe("keep my draft");
  } finally {
    await t.close();
  }
});

test("Enter cannot double-send while pending and keeps the next draft editable", async () => {
  const pending = Promise.withResolvers<Response>();
  const t = await mount("quests", [], pending.promise);
  try {
    await t.click('[aria-label="Open Arise chat"]');
    const area = await write("send once");
    expect(area.closest("form")?.querySelector('button[type="submit"]')).toBeNull();
    const enter = async () => act(async () => {
      const event = new Event("keydown", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "key", { value: "Enter" });
      area.dispatchEvent(event);
    });
    await enter();
    await write("next draft");
    await enter();
    expect(t.posts).toEqual([{ agent: "arise", text: "send once", quest: "q" }]);
    expect(area.value).toBe("next draft");
  } finally {
    pending.resolve(Response.json({ error: "Please retry" }, { status: 503 }));
    await t.close();
  }
});

test("the same Arise bubble and draft survive navigation across every page", async () => {
  const t = await mount("settings");
  try {
    await t.click('[aria-label="Open Arise chat"]');
    expect(document.body.textContent).toContain("Ask Arise to help with your work");
    const dialog = t.dialog();
    const area = await write("Keep this draft");
    for (const tab of ["quests", "agents", "logs", "config", "settings"] as const) {
      await t.render({ tab, id: tab === "quests" ? "q" : null });
      expect(t.dialog()).toBe(dialog);
      expect(document.querySelector('textarea[aria-label="Message Arise"]')).toBe(area);
      expect(area.value).toBe("Keep this draft");
      expect(document.querySelectorAll('[aria-label="Hide Arise chat"]')).toHaveLength(1);
    }
    expect(document.body.textContent).not.toContain("Ask Arise about this quest");
    await t.click("New chat");
    expect(document.body.textContent).toContain("Ask Arise to help with your work");
  } finally {
    await t.close();
  }
});

test("existing Arise conversations remain selected across navigation and new sessions without showing other agents", async () => {
  const sessions = [session("worker-chat", "worker"), session("arise-quest"), session("arise-general", "arise", null)];
  const t = await mount("quests", sessions);
  try {
    await t.click('[aria-label="Open Arise chat"]');
    const history = document.querySelector<HTMLElement>('[aria-label="Arise conversations"]');
    expect(history?.querySelector('[aria-current="true"]')?.getAttribute("title")).toBe("arise-quest");
    expect(history?.textContent).not.toContain("worker-chat");
    expect(t.calls).not.toContain("/api/chats/worker-chat");
    await t.render({ tab: "settings", id: null });
    sessions.unshift(session("new-quest-chat"));
    await t.refresh();
    expect(history?.querySelector('[aria-current="true"]')?.getAttribute("title")).toBe("arise-quest");
    expect(document.querySelector('a[title="q"]')?.getAttribute("href")).toBe("#/quests/q");
    if (!history) throw new Error("Missing history");
    await t.click('[title="arise-general"]');
    expect(history.querySelector('[aria-current="true"]')?.getAttribute("title")).toBe("arise-general");
    expect(document.querySelector('a[title="q"]')).toBeNull();
    await t.click("New chat");
    expect(document.body.textContent).toContain("Ask Arise to help with your work");
  } finally {
    await t.close();
  }
});

test("conversation sidebar collapses without losing selection or draft and renders short opening intent", async () => {
  const chat = session("chat");
  chat.title = "Please help me fix chat scrolling because long logs are clipped";
  const t = await mount("quests", [chat]);
  try {
    await t.click('[aria-label="Open Arise chat"]');
    expect(document.querySelector("select")).toBeNull();
    expect(document.querySelector(`[title="${chat.title}"]`)?.textContent).toBe("fix chat scrollingidle");
    const area = await write("Keep this draft");
    await t.click('[aria-label="Collapse conversations"]');
    expect(document.querySelector('[aria-label="Conversation history"]')).toBeNull();
    expect(document.querySelector('[aria-label="Arise conversations"]')?.querySelector('[aria-label="Expand conversations"]') !== null).toBe(true);
    expect(area.value).toBe("Keep this draft");
    await t.click('[aria-label="Expand conversations"]');
    expect(document.querySelector('[aria-current="true"]')?.getAttribute("title")).toBe(chat.title);
    expect(area.value).toBe("Keep this draft");
  } finally {
    await t.close();
  }
});

test("a new conversation outside a quest always uses Arise without a quest binding", async () => {
  const t = await mount("logs");
  try {
    await t.click('[aria-label="Open Arise chat"]');
    const area = await write("Help with logs");
    await act(async () => {
      const event = new Event("keydown", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "key", { value: "Enter" });
      area.dispatchEvent(event);
    });
    expect(t.posts).toEqual([{ agent: "arise", text: "Help with logs" }]);
    expect(t.calls).not.toContain("/api/quests/q/chat");
  } finally {
    await t.close();
  }
});

test("large conversation history mounts one batch while keeping an older selected session accessible", async () => {
  const sessions = Array.from({ length: 10000 }, (_, index) => session(`chat-${index}`));
  const t = await mount("quests", sessions);
  try {
    await t.click('[aria-label="Open Arise chat"]');
    const history = () => document.querySelector('[aria-label="Conversation history"]');
    expect(history()?.querySelectorAll("button[title]")).toHaveLength(50);
    await t.click("Older chats");
    expect(history()?.querySelectorAll("button[title]")).toHaveLength(100);
    await t.click('[title="chat-99"]');
    await t.click('[aria-label="Collapse conversations"]');
    await t.click('[aria-label="Expand conversations"]');
    expect(history()?.querySelectorAll("button[title]")).toHaveLength(100);
    expect(history()?.querySelector('[aria-current="true"]')?.getAttribute("title")).toBe("chat-99");
  } finally {
    await t.close();
  }
});

test("conversation sidebar resizing preserves width and draft across collapse", async () => {
  const t = await mount();
  try {
    await t.click('[aria-label="Open Arise chat"]');
    const area = await write("keep draft");
    const grip = document.querySelector<HTMLElement>('[aria-label="Resize conversations"]');
    if (!grip) throw new Error("Missing sidebar resize handle");
    const key = async (value: string) => {
      const event = new Event("keydown", { bubbles: true, cancelable: true });
      Object.defineProperties(event, { key: { value }, shiftKey: { value: true } });
      await act(async () => { grip.dispatchEvent(event); });
    };
    await key("ArrowRight");
    expect(grip.getAttribute("aria-valuenow")).toBe("240");
    await t.click('[aria-label="Collapse conversations"]');
    await t.click('[aria-label="Expand conversations"]');
    expect(document.querySelector('[aria-label="Resize conversations"]')?.getAttribute("aria-valuenow")).toBe("240");
    expect(area.value).toBe("keep draft");
    const title = document.querySelector("[data-conversation-title]");
    expect(title?.classList.contains("line-clamp-2") ?? false).toBe(false);
  } finally {
    await t.close();
  }
});

test("session status shows actual activity and turn duration without reading transcripts", async () => {
  const chat = session("working-chat");
  chat.status = "working";
  chat.activity = { step: "Tool · registry_validate", startedAt: 1000, finishedAt: 62000 };
  const t = await mount("quests", [chat]);
  try {
    await t.click('[aria-label="Open Arise chat"]');
    const status = document.querySelector('[data-chat-status="working"]');
    expect(status?.textContent).toContain("Tool · registry_validate");
    expect(status?.querySelector('[aria-label="Turn duration"]')?.textContent).toBe("1m 1s");
    expect(status?.querySelectorAll(".sys-loader [data-rune]")).toHaveLength(3);
    expect(t.calls).not.toContain("/api/chats/working-chat/transcript");
  } finally {
    await t.close();
  }
});

test("chat keyboard resizing stays within the viewport and retains its size after reopening", async () => {
  const t = await mount();
  try {
    await t.click('[aria-label="Open Arise chat"]');
    const dialog = t.dialog();
    const grip = document.querySelector<HTMLElement>('[aria-label="Resize quest chat"]');
    if (!dialog || !grip) throw new Error("Missing resizable chat");
    Object.defineProperty(dialog, "getBoundingClientRect", { value: () => new window.DOMRect(
      0, 0, Number.parseFloat(dialog.style.width) || 480, Number.parseFloat(dialog.style.height) || 400,
    ) });
    const key = async (value: string) => {
      const event = new Event("keydown", { bubbles: true });
      Object.defineProperties(event, { key: { value }, shiftKey: { value: true } });
      await act(async () => { grip.dispatchEvent(event); });
    };
    await key("ArrowLeft");
    await key("ArrowUp");
    expect(dialog.style.width).toBe("544px");
    expect(dialog.style.height).toBe("464px");
    for (let i = 0; i < 20; i++) await key("ArrowLeft");
    expect(dialog.style.width).toBe(`${window.innerWidth - 40}px`);
    for (let i = 0; i < 20; i++) await key("ArrowRight");
    for (let i = 0; i < 20; i++) await key("ArrowDown");
    expect(dialog.style.width).toBe("320px");
    expect(dialog.style.height).toBe("240px");
    await t.click('[aria-label="Close Arise chat"]');
    await t.click('[aria-label="Open Arise chat"]');
    expect(t.dialog()?.style.width).toBe("320px");
    expect(t.dialog()?.style.height).toBe("240px");
  } finally {
    await t.close();
  }
});

test("Arise starts a chat linked to the quest without an agent selector", async () => {
  const t = await mount();
  try {
    await t.click('[aria-label="Open Arise chat"]');
    const area = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message Arise"]');
    if (!area) throw new Error("Missing composer");
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set;
    await act(async () => {
      setter?.call(area, "why stuck?");
      area.dispatchEvent(new Event("input", { bubbles: true }));
      await Bun.sleep(10);
    });
    await act(async () => {
      const event = new Event("keydown", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "key", { value: "Enter" });
      area.dispatchEvent(event);
      await Bun.sleep(30);
    });
    expect(t.posts).toEqual([{ agent: "arise", text: "why stuck?", quest: "q" }]);
  } finally {
    await t.close();
  }
});
