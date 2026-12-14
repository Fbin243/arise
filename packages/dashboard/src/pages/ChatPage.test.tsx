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

async function render(status = "idle", hash = "#/chat/c1") {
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
  window.location.hash = hash;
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

function element<T extends HTMLElement = HTMLElement>(container: HTMLElement, selector: string): T {
  const node = container.querySelector<T>(selector);
  if (!node) throw new Error(`Missing ${selector}`);
  return node;
}

async function writeDraft(area: HTMLTextAreaElement, text: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set;
    setter?.call(area, text);
    area.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function submit(container: HTMLElement, text: string) {
  const area = element<HTMLTextAreaElement>(container, 'textarea[aria-label="Message or command"]');
  await writeDraft(area, text);
  await act(async () => {
    area.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });
  await settle();
}

async function drag(target: HTMLElement, type: string, types = ["Files"], files: File[] = []) {
  const transfer = { types, files, dropEffect: "none" };
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", { value: transfer });
  await act(async () => { target.dispatchEvent(event); });
  return { prevented: event.defaultPrevented, effect: transfer.dropEffect };
}

function attached(container: HTMLElement) {
  return [...container.querySelectorAll('[aria-label="Attached files"] span[title]')].map((node) => node.textContent);
}

async function pick(container: HTMLElement, file: File) {
  const input = element<HTMLInputElement>(container, "input[type=file]");
  const button = element<HTMLButtonElement>(container, 'button[aria-label="Attach files"]');
  await act(async () => {
    input.addEventListener("click", () => {
      Object.defineProperty(input, "files", { value: [file], configurable: true });
      input.dispatchEvent(new Event("change", { bubbles: true }));
    }, { once: true });
    button.click();
  });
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

test("dropping over nested message history appends to picker attachments without submitting or clearing the draft", async () => {
  const { container, calls } = await render();
  const history = element(container, '[aria-label="Conversation messages"]');
  const message = element(history, "p");
  const area = element<HTMLTextAreaElement>(container, 'textarea[aria-label="Message or command"]');
  expect(await drag(history, "dragenter")).toEqual({ prevented: true, effect: "none" });
  await drag(history, "dragleave");
  await writeDraft(area, "Review these");
  const picked = new File(["old"], "picked.txt", { type: "text/plain" });
  await pick(container, picked);
  expect(attached(container)).toEqual(["picked.txt"]);

  expect(await drag(history, "dragenter")).toEqual({ prevented: true, effect: "none" });
  await drag(message, "dragenter");
  await drag(history, "dragleave");
  expect(element(container, 'section[aria-label="Conversation"]').textContent).toContain("Drop files to attach");
  expect(await drag(message, "dragover")).toEqual({ prevented: true, effect: "copy" });
  const image = new File(["png"], "dropped.png", { type: "image/png" });
  const notes = new File(["new"], "dropped.txt", { type: "text/plain" });
  expect((await drag(message, "drop", ["Files"], [image, notes])).prevented).toBe(true);

  expect(container.textContent).not.toContain("Drop files to attach");
  expect(attached(container)).toEqual(["picked.txt", "dropped.png", "dropped.txt"]);
  expect(container.querySelector('[aria-label="Attached files"] img')?.getAttribute("src")).toStartWith("blob:");
  expect(area.value).toBe("Review these");
  expect(posts(calls)).toEqual([]);

  await submit(container, area.value);
  expect(posts(calls)).toEqual([["/api/chats/c1/messages", { text: "Review these", files: [
    { name: "picked.txt", mime: picked.type, data: "b2xk" },
    { name: "dropped.png", mime: "image/png", data: "cG5n" },
    { name: "dropped.txt", mime: notes.type, data: "bmV3" },
  ] }]]);
  expect(attached(container)).toEqual([]);
});

test("the empty conversation accepts files, scopes feedback, and shares validation with the picker", async () => {
  const { container, calls } = await render("idle", "#/chat");
  const blank = element(container, 'section[aria-label="Conversation"] > div:first-child p');
  const sidebar = element(container, 'nav[aria-label="Sessions"]');
  const area = element(container, 'textarea[aria-label="Message or command"]');
  expect((await drag(sidebar, "dragenter")).prevented).toBe(false);
  expect((await drag(sidebar, "drop", ["Files"], [new File(["x"], "ignored.txt")])).prevented).toBe(false);
  for (const type of ["dragenter", "dragover", "drop"]) {
    expect((await drag(blank, type, ["text/plain"])).prevented).toBe(false);
  }
  expect(container.textContent).not.toContain("Drop files to attach");
  expect(attached(container)).toEqual([]);

  await drag(blank, "dragenter");
  expect(container.textContent).toContain("Drop files to attach");
  await drag(blank, "dragleave");
  expect(container.textContent).not.toContain("Drop files to attach");

  const huge = new File([new Uint8Array(10 * 1024 * 1024 + 1)], "huge.bin");
  await drag(blank, "drop", ["Files"], [huge, new File(["x"], "blank.txt")]);
  expect(container.querySelector('[role="alert"]')?.textContent).toBe("huge.bin is larger than 10 MB.");
  expect(attached(container)).toEqual(["blank.txt"]);
  await drag(area, "drop", ["Files"], [new File(["y"], "composer.txt")]);
  expect(container.querySelector('[role="alert"]')).toBeNull();
  expect(attached(container)).toEqual(["blank.txt", "composer.txt"]);
  expect(posts(calls)).toEqual([]);

  await submit(container, "");
  expect(posts(calls)).toEqual([["/api/chats", { agent: "arise", text: "", files: [
    { name: "blank.txt", mime: "application/octet-stream", data: "eA==" },
    { name: "composer.txt", mime: "application/octet-stream", data: "eQ==" },
  ] }]]);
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
