import { afterAll, expect, test } from "bun:test";
import { createApiClient } from "@arise/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Window } from "happy-dom";
import { act } from "react";
import { type ChatSession, setHttpClient } from "../api";
import { quest } from "../pages/quest-detail-fixture";
import { QuestChat } from "./QuestChat";

const window = new Window({ url: "http://quest-chat.test/#/quests/q" });
const previous = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  window, document: window.document, navigator: window.navigator, HTMLElement: window.HTMLElement,
  HTMLTextAreaElement: window.HTMLTextAreaElement, ResizeObserver: window.ResizeObserver, Event: window.Event,
  KeyboardEvent: window.KeyboardEvent, IS_REACT_ACT_ENVIRONMENT: true,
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

const chat = { step: "build", targets: [{ step: "build", agent: "worker", canApply: false }], before: null, items: [
  { id: "1", kind: "chat.user", text: "why?", detail: "", ts: 1, cursor: 1 },
  { id: "2", kind: "chat.reply", text: "because", detail: "", ts: 2, cursor: 2 },
] };

function conversation(id: string, status: ChatSession["status"]): ChatSession {
  return {
    id, agent: "arise", title: id, questId: "q", origin: "user", status, sessionId: null,
    queued: 0, costUsd: 0, preview: null, createdAt: 1, updatedAt: 2, closedAt: null,
  };
}

function chatApi(request: Request, sessions: ChatSession[], fail: boolean) {
  const path = new URL(request.url).pathname;
  if (path === "/api/chats" && request.method === "GET") return Response.json({ items: sessions });
  if (path === "/api/chats") {
    const created = conversation("created-chat", "working");
    sessions.unshift(created);
    return Response.json(created, { status: 201 });
  }
  const match = /^\/api\/chats\/([^/]+)(?:\/([^/]+))?$/.exec(path);
  const session = sessions.find((item) => item.id === match?.[1]);
  if (!match || !session) return Response.json(chat);
  if (request.method === "GET") return Response.json({ chat: session, messages: [] });
  if (fail) return Response.json({ error: "Runtime unavailable" }, { status: 503 });
  if (match[2] === "stop") {
    session.status = "closed";
    sessions.reverse();
  } else {
    session.status = match[2] === "interrupt" ? "idle" : "working";
  }
  return Response.json(session);
}

async function mount(stuck: boolean, sessions: ChatSession[] = [], fail = false) {
  const calls: string[] = [];
  const posts: { path: string; body: unknown }[] = [];
  setHttpClient(createApiClient("http://quest-chat.test", async (input, init) => {
    const request = new Request(input, init);
    const path = new URL(request.url).pathname;
    calls.push(path);
    if (request.method === "POST") posts.push({ path, body: request.body ? await request.json() : null });
    return chatApi(request, sessions, fail);
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const finding = { reason: "gate" as const, detail: "waiting on review", step: null, evidence: [], count: 1, key: "k" };
  const data = stuck ? { ...quest, doctor: { stuck: [finding], reminders: [] } } : quest;
  await act(async () => root.render(<QueryClientProvider client={client}><QuestChat quest={data} /></QueryClientProvider>));
  const click = async (selector: string) => {
    const button = selector.startsWith("[") || selector.startsWith("li:")
      ? document.querySelector<HTMLButtonElement>(selector)
      : [...document.querySelectorAll<HTMLButtonElement>("button")].find((item) => item.textContent === selector);
    if (!button) throw new Error(`Missing ${selector}`);
    await act(async () => { button.click(); await Bun.sleep(20); });
  };
  const dialog = () => document.querySelector<HTMLElement>('[role="dialog"][aria-label="Quest chat"]');
  const openArise = async () => { await click('[aria-label="Open quest chat"]'); if (!stuck) await click("Arise"); };
  return { calls, posts, click, dialog, openArise, close: async () => { await act(async () => root.unmount()); client.clear(); host.remove(); } };
}

function composer() {
  const area = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message arise"]');
  if (!area) throw new Error("Missing composer");
  return area;
}

async function type(value: string) {
  await act(async () => {
    const area = composer();
    area.focus();
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set?.call(area, value);
    area.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function key(keyValue: string, modifiers: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", { key: keyValue, bubbles: true, cancelable: true, ...modifiers });
  await act(async () => { composer().dispatchEvent(event); });
  await act(async () => { await Bun.sleep(20); });
  return event.defaultPrevented;
}

function options() {
  return [...document.querySelectorAll('[role="option"]')].map((option) => option.textContent);
}

async function settleUntil(ready: () => boolean) {
  for (let attempt = 0; attempt < 40 && !ready(); attempt++) {
    await act(async () => { await Bun.sleep(10); });
  }
  expect(ready()).toBe(true);
}

test("the chat bubble opens one window that switches between agent chat and arise without polling while closed", async () => {
  const t = await mount(false);
  try {
    expect(t.dialog()?.hidden).toBe(true);
    expect(t.calls).toHaveLength(0);
    await t.click('[aria-label="Open quest chat"]');
    expect(t.dialog()?.hidden).toBe(false);
    expect(t.calls).toContain("/api/quests/q/chat");
    expect(t.calls).toContain("/api/agents");
    const bubbles = [...document.querySelectorAll('ol[aria-label="Agent chat messages"] > li')].map((li) => li.getAttribute("data-side"));
    expect(bubbles).toEqual(["user", "agent"]);
    expect(document.body.textContent).toContain("worker");
    await t.click("Arise");
    expect(document.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe("Arise");
    expect(t.calls.at(-1)).toBe("/api/chats");
    expect(document.body.textContent).toContain("Ask arise about this quest");
    await t.click('[aria-label="Close quest chat"]');
    expect(t.dialog()?.hidden).toBe(true);
    expect(document.querySelector('[aria-label="Close quest chat"]')).toBeNull();
  } finally {
    await t.close();
  }
});

test("stuck quests badge the bubble and open the arise chat", async () => {
  const t = await mount(true);
  try {
    expect(document.querySelector('[aria-label="Open quest chat"]')?.getAttribute("title")).toContain("1 stuck finding");
    await t.click('[aria-label="Open quest chat"]');
    expect(document.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain("Arise");
    expect(document.querySelector('ul[aria-label="Health findings"]')?.textContent).toContain("waiting on review");
  } finally {
    await t.close();
  }
});

test("the arise tab starts a chat linked to the quest", async () => {
  const t = await mount(false);
  try {
    await t.openArise();
    await type("why stuck?\nCheck the last step.");
    expect(await key("Enter")).toBe(false);
    expect(await key("Enter", { ctrlKey: true, isComposing: true })).toBe(false);
    expect(t.posts).toEqual([]);
    expect(await key("Enter", { metaKey: true })).toBe(true);
    expect(t.posts).toEqual([{ path: "/api/chats", body: { agent: "arise", text: "why stuck?\nCheck the last step.", quest: "q" } }]);
    await settleUntil(() => composer().value === "");
    await type("//stop");
    expect(options()).toEqual([]);
    await settleUntil(() => composer().form?.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled === false);
    expect(await key("Enter", { ctrlKey: true })).toBe(true);
    await settleUntil(() => t.posts.length === 2);
    expect(t.posts.at(-1)).toEqual({ path: "/api/chats/created-chat/messages", body: { text: "/stop" } });
  } finally {
    await t.close();
  }
});

test("the bubble reveals a scoped menu and completes by keyboard or pointer without sending", async () => {
  const t = await mount(false);
  try {
    await t.openArise();
    expect(document.getElementById(composer().getAttribute("aria-describedby") ?? "")?.textContent).toContain("Type / for Arise chat commands");
    expect([...document.querySelectorAll("button")].some((button) => button.textContent === "/ Commands")).toBe(false);
    await type("/");
    expect(options()).toEqual([expect.stringContaining("/stop"), expect.stringContaining("/interrupt"), expect.stringContaining("/help")]);
    expect(document.activeElement).toBe(composer());
    expect(await key("ArrowDown")).toBe(true);
    expect(document.getElementById(composer().getAttribute("aria-activedescendant") ?? "")?.textContent).toContain("/interrupt");
    expect(await key("ArrowUp")).toBe(true);
    expect(await key("Enter")).toBe(true);
    expect(composer().value).toBe("/stop");
    expect(options()).toEqual([]);
    await type("/IN");
    expect(options()).toEqual([expect.stringContaining("/interrupt")]);
    expect(await key("Enter", { shiftKey: true })).toBe(false);
    expect(await key("Enter", { isComposing: true })).toBe(false);
    expect(await key("Tab")).toBe(true);
    expect(composer().value).toBe("/interrupt");
    await type("/missing");
    expect(t.dialog()?.textContent).toContain("No matching Arise chat commands.");
    expect(await key("Escape")).toBe(true);
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    expect(composer().value).toBe("/missing");
    await type("/");
    await t.click('li:last-child [role="option"]');
    expect(composer().value).toBe("/help");
    expect(document.activeElement).toBe(composer());
    await t.click("Run");
    expect(composer().value).toBe("");
    const status = t.dialog()?.querySelector('[role="status"]')?.textContent;
    expect(status).toContain("/interrupt");
    expect(status).not.toContain("/delete");
    expect(t.posts).toEqual([]);
  } finally {
    await t.close();
  }
});

test("interrupt and stop act on only the working conversation shown in the bubble", async () => {
  const t = await mount(false, [conversation("bubble-chat-id", "working"), conversation("other-chat-id", "idle")]);
  try {
    await t.openArise();
    expect(t.dialog()?.textContent).toContain("arise is working");
    await type("/interrupt");
    await key("Enter", { ctrlKey: true });
    expect(t.posts).toEqual([{ path: "/api/chats/bubble-chat-id/interrupt", body: null }]);
    expect(t.dialog()?.textContent).toContain("The session stays open");
    await type("/stop");
    await t.click("Run");
    expect(t.posts.at(-1)).toEqual({ path: "/api/chats/bubble-chat-id/stop", body: null });
    expect(t.dialog()?.textContent).toContain("This session is closed. A new message reopens it.");
    expect(t.dialog()?.textContent).not.toContain("/new");
    expect(t.calls).not.toContain("/api/chats/other-chat-id");
    await type("/stop");
    await t.click("Run");
    expect(t.dialog()?.textContent).toContain("No open Arise chat session.");
    expect(t.posts).toHaveLength(2);
  } finally {
    await t.close();
  }
});

test("empty and unsupported commands stay local; control errors show in the Arise tab", async () => {
  const empty = await mount(false);
  try {
    await empty.openArise();
    await type("/stop");
    await empty.click("Run");
    expect(empty.dialog()?.querySelector('[role="alert"]')?.textContent).toBe("No open Arise chat session.");
    await type("/delete");
    await empty.click("Run");
    expect(empty.dialog()?.querySelector('[role="alert"]')?.textContent).toContain("unavailable");
    await type("/stop now");
    await empty.click("Run");
    expect(empty.dialog()?.querySelector('[role="alert"]')?.textContent).toContain("takes no arguments");
    expect(empty.posts).toEqual([]);
  } finally {
    await empty.close();
  }
  const failed = await mount(false, [conversation("working", "working")], true);
  try {
    await failed.openArise();
    await type("/interrupt");
    await failed.click("Run");
    expect(failed.dialog()?.querySelector('[role="alert"]')?.textContent).toBe("Runtime unavailable");
    await type("retain this on error");
    expect(await key("Enter", { ctrlKey: true })).toBe(true);
    expect(failed.posts.at(-1)).toEqual({ path: "/api/chats/working/messages", body: { text: "retain this on error" } });
    expect(failed.dialog()?.querySelector('[role="alert"]')?.textContent).toBe("Runtime unavailable");
    expect(composer().value).toBe("retain this on error");
  } finally {
    await failed.close();
  }
});
