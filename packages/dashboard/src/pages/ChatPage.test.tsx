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

function quest(id: string, lane: string) {
  return { id, title: `Session ${id}`, status: lane === "done" ? "Done" : "Waiting", lane, facts: { "conversation.agent": "arise" }, createdAt: Date.now() - 1000, labels: {} };
}

function detail(id: string, lane: string) {
  return { ...quest(id, lane), prompt: "hello arise", pipeline: "conversation", steps: [{ id: "talk", kind: "agent", bot: "arise", status: "success", detail: "Hi, how can I help?", outputFile: null, sessionIds: ["s1"] }] };
}

function Screen() {
  const route = useRoute();
  return <ChatPage route={route} />;
}

async function render(lane = "waiting") {
  const calls: Call[] = [];
  setHttpClient(
    createApiClient("http://chat.test", async (input, init) => {
      const request = new Request(input, init);
      const url = new URL(request.url);
      const body = request.method === "GET" ? null : await request.json();
      calls.push({ method: request.method, path: url.pathname, body });
      if (url.pathname === "/api/quests") return Response.json([quest("q1", lane), { ...quest("other", "waiting"), facts: {} }]);
      const one = /^\/api\/quests\/([^/]+)$/.exec(url.pathname)?.[1];
      if (one) return Response.json(detail(one, one === "q1" ? lane : "waiting"));
      if (url.pathname.endsWith("/chat")) return Response.json(request.method === "GET" ? { step: "talk", targets: [], items: [{ id: "c1", kind: "chat.user", text: "status?" }, { id: "c2", kind: "chat.reply", text: "All green." }], before: null } : { step: "talk" });
      if (url.pathname === "/api/requests") return Response.json({ id: "q2" }, { status: 201 });
      if (url.pathname.endsWith("/stop") || url.pathname.endsWith("/interrupt")) return Response.json({ ok: true });
      if (url.pathname === "/api/registry/agents") return Response.json({ items: [{ id: "helper", enabled: true }, { id: "off", enabled: false }] });
      return Response.json({ items: [] });
    }),
  );
  window.location.hash = "#/chat/q1";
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
    area.closest("form")?.requestSubmit();
  });
  await settle();
}

function posts(calls: Call[]) {
  return calls.filter((call) => call.method === "POST").map((call) => [call.path, call.body]);
}

test("lists only conversation sessions and shows the opening exchange with the chat", async () => {
  const { container } = await render();
  const sessions = container.querySelector('[aria-label="Chat sessions"]');
  expect(sessions?.textContent).toContain("Session q1");
  expect(sessions?.textContent).not.toContain("Session other");
  const thread = container.querySelector('[aria-label="Conversation messages"]')?.textContent ?? "";
  expect(thread).toContain("hello arise");
  expect(thread).toContain("Hi, how can I help?");
  expect(thread).toContain("All green.");
});

test("plain text continues the open session through step chat", async () => {
  const { container, calls } = await render();
  await submit(container, "deploy it");
  expect(posts(calls)).toEqual([["/api/quests/q1/chat", { step: "talk", text: "deploy it" }]]);
});

test("commands stop, interrupt, switch agent and list help", async () => {
  const { container, calls } = await render();
  await submit(container, "/interrupt");
  await submit(container, "/stop");
  expect(posts(calls).map(([path]) => path)).toEqual(["/api/quests/q1/interrupt", "/api/quests/q1/stop"]);
  expect(container.textContent).toContain("Session stopped.");
  await submit(container, "/agent helper");
  expect(container.textContent).toContain("New sessions will use helper.");
  await submit(container, "/help");
  expect(container.textContent).toContain("/new [message]");
  await submit(container, "/nope");
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("Unknown command /nope");
});

test("/new with text starts a conversation quest with the chosen agent", async () => {
  const { container, calls } = await render();
  await submit(container, "/agent helper");
  await submit(container, "/new check the pipelines");
  expect(posts(calls)).toEqual([[
    "/api/requests",
    { text: "check the pipelines", source: "http", pipeline: "conversation", facts: { "conversation.agent": "helper" } },
  ]]);
  expect(window.location.hash).toBe("#/chat/q2");
});

test("a message after the session ended starts a new one", async () => {
  const { container, calls } = await render("done");
  expect(container.textContent).toContain("This session has ended.");
  await submit(container, "/stop");
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("No open session.");
  await submit(container, "again");
  expect(posts(calls).map(([path]) => path)).toEqual(["/api/requests"]);
});

test("/new without text opens a blank session", async () => {
  const { container } = await render();
  await submit(container, "/new");
  expect(window.location.hash).toBe("#/chat");
  expect(container.textContent).toContain("Your first message starts a session with arise.");
});
