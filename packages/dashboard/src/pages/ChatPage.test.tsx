import { afterAll, afterEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createApiClient } from "@arise/client";
import { setHttpClient } from "../api";
import { ScopeProvider } from "../scope";
import { useRoute } from "../use-route";
import { ChatPage } from "./ChatPage";

const window = new Window({ url: "http://chat.test" });
const original = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  window,
  document: window.document,
  navigator: window.navigator,
  Event: window.Event,
  KeyboardEvent: window.KeyboardEvent,
  Node: window.Node,
  HTMLElement: window.HTMLElement,
  HTMLTextAreaElement: window.HTMLTextAreaElement,
  MutationObserver: window.MutationObserver,
  IS_REACT_ACT_ENVIRONMENT: true,
})) {
  original.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}
const { createRoot } = await import("react-dom/client");
let cleanup = () => undefined;
afterEach(() => act(cleanup));
afterAll(async () => {
  for (const [key, descriptor] of original) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  await window.happyDOM.close();
});

interface Call {
  method: string;
  path: string;
  body: unknown;
}

function chat(id: string, status: string) {
  return { id, agent: "arise", title: `Session ${id}`, questId: null, origin: "user", status, sessionId: null, queued: 0, costUsd: 0, preview: null, createdAt: Date.now() - 1000, updatedAt: Date.now() - 1000, closedAt: null };
}

const messages = [
  { id: 1, chatId: "c1", role: "user", text: "hello arise", files: [], costUsd: 0, tokens: 0, createdAt: 1 },
  { id: 2, chatId: "c1", role: "agent", text: "All green.", files: [], costUsd: 0, tokens: 0, createdAt: 2 },
];

function Screen() {
  const route = useRoute();
  return <ChatPage route={route} />;
}

async function render(status = "idle") {
  const calls: Call[] = [];
  setHttpClient(
    createApiClient("http://chat.test", async (input, init) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      const body = request.method === "GET" || request.method === "DELETE" ? null : await request.text().then((text) => (text ? JSON.parse(text) : null));
      calls.push({ method: request.method, path: url.pathname, body });
      if (url.pathname === "/api/chats" && request.method === "GET") return Response.json({ items: [chat("c1", status)] });
      if (url.pathname === "/api/chats") return Response.json(chat("c2", "working"), { status: 201 });
      const one = /^\/api\/chats\/([^/]+)$/.exec(url.pathname)?.[1];
      if (one && request.method === "GET") return Response.json({ chat: chat(one, status), messages: one === "c1" ? messages : [] });
      if (url.pathname.startsWith("/api/chats/")) return Response.json(request.method === "DELETE" ? { ok: true } : chat("c1", status));
      if (url.pathname === "/api/registry/agents") return Response.json({ items: [{ id: "helper", enabled: true }, { id: "off", enabled: false }] });
      return Response.json({ items: [] });
    }),
  );
  window.location.hash = "#/chat/c1";
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  cleanup = () => {
    root.unmount();
    client.clear();
    container.remove();
  };
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <ScopeProvider>
          <Screen />
        </ScopeProvider>
      </QueryClientProvider>,
    ),
  );
  await settle();
  return { container, calls };
}

async function settle() {
  await act(async () => {
    await Bun.sleep(40);
  });
}

async function submit(container: HTMLElement, text: string) {
  const area = container.querySelector<HTMLTextAreaElement>("textarea");
  if (!area) throw new Error("Missing composer");
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set;
    setter?.call(area, text);
    area.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    area.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });
  await settle();
}

function posts(calls: Call[]) {
  return calls.filter((call) => call.method === "POST").map((call) => [call.path, call.body]);
}

test("lists chat sessions and shows the selected thread", async () => {
  const { container } = await render();
  expect(container.querySelector('[aria-label="Chat sessions"]')?.textContent).toContain("Session c1");
  const thread = container.querySelector('[aria-label="Conversation messages"]')?.textContent ?? "";
  expect(thread).toContain("hello arise");
  expect(thread).toContain("All green.");
});

test("plain text continues the selected session", async () => {
  const { container, calls } = await render();
  expect(container.querySelector('button[type="submit"]')).toBeNull();
  await submit(container, "deploy it");
  expect(posts(calls)).toEqual([["/api/chats/c1/messages", { text: "deploy it" }]]);
});

test("commands interrupt, stop, switch agent and list help", async () => {
  const { container, calls } = await render();
  await submit(container, "/interrupt");
  await submit(container, "/stop");
  expect(posts(calls).map(([path]) => path)).toEqual(["/api/chats/c1/interrupt", "/api/chats/c1/stop"]);
  expect(container.textContent).toContain("Session stopped.");
  await submit(container, "/agent helper");
  expect(container.textContent).toContain("New sessions will use helper.");
  await submit(container, "/help");
  expect(container.textContent).toContain("/new [message]");
  await submit(container, "/nope");
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("Unknown command /nope");
});

test("/new with text starts a session with the chosen agent", async () => {
  const { container, calls } = await render();
  await submit(container, "/agent helper");
  await submit(container, "/new check the pipelines");
  expect(posts(calls)).toEqual([["/api/chats", { agent: "helper", text: "check the pipelines" }]]);
  expect(window.location.hash).toBe("#/chat/c2");
});

test("a closed session cannot be stopped but a message reopens it", async () => {
  const { container, calls } = await render("closed");
  expect(container.textContent).toContain("This session is closed.");
  await submit(container, "/stop");
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("No open session.");
  await submit(container, "again");
  expect(posts(calls)).toEqual([["/api/chats/c1/messages", { text: "again" }]]);
});

test("/delete removes the session and /new without text opens a blank one", async () => {
  const { container, calls } = await render();
  await submit(container, "/delete");
  expect(calls.some((call) => call.method === "DELETE" && call.path === "/api/chats/c1")).toBe(true);
  expect(window.location.hash).toBe("#/chat");
  await submit(container, "/new");
  expect(container.textContent).toContain("Your first message starts a session with arise.");
});
