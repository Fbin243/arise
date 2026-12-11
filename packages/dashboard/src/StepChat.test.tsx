import { afterAll, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createApiClient } from "@arise/client";
import { setHttpClient } from "./api";
import { StepChat } from "./StepChat";

const window = new Window({ url: "http://chat.test" });
const saved = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  window, document: window.document, navigator: window.navigator, HTMLElement: window.HTMLElement,
  HTMLInputElement: window.HTMLInputElement, HTMLTextAreaElement: window.HTMLTextAreaElement,
  ResizeObserver: window.ResizeObserver, Event: window.Event, KeyboardEvent: window.KeyboardEvent, IS_REACT_ACT_ENVIRONMENT: true,
})) {
  saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}
const { createRoot } = await import("react-dom/client");
afterAll(async () => {
  for (const [key, descriptor] of saved) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  await window.happyDOM.close();
});

const page = {
  step: "build", targets: [{ step: "build", agent: "worker", canApply: true }], before: 10,
  items: [
    { id: "1", kind: "chat.user", text: "why?", detail: "", ts: 1, cursor: 1 },
    { id: "2", kind: "chat.reply", text: "because", detail: "", ts: 2, cursor: 2 },
    { id: "3", kind: "chat.applied", text: "updated", detail: "", ts: 3, cursor: 3 },
    { id: "4", kind: "chat.error", text: "provider error", detail: "", ts: 4, cursor: 4 },
  ],
};

async function view(data: unknown = page, terminal = false, fail = false) {
  const calls: Request[] = [];
  setHttpClient(createApiClient("http://chat.test", (input, init) => {
    const req = new Request(input, init);
    calls.push(req);
    if (fail) return Promise.resolve(Response.json({ error: "offline" }, { status: 503 }));
    return Promise.resolve(Response.json(req.method === "POST" ? { state: "queued" } : data));
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(<QueryClientProvider client={client}><StepChat id="q" terminal={terminal} /></QueryClientProvider>);
    await Bun.sleep(20);
  });
  await act(async () => { await Bun.sleep(20); });
  return { host, calls, client, close: async () => {
    await act(async () => root.unmount());
    client.clear();
    host.remove();
  } };
}

async function click(host: HTMLElement, label: string) {
  const button = [...host.querySelectorAll("button")].find((item) => item.textContent?.trim() === label);
  if (!button) throw new Error(`Missing ${label}`);
  await act(async () => { button.click(); await Bun.sleep(20); });
}

test("step chat sends and applies to the selected step without offering a quest-wide interrupt", async () => {
  const t = await view();
  try {
    expect([...t.host.querySelectorAll('ol[aria-label="Agent chat messages"] > li')].map((li) => li.getAttribute("data-side"))).toEqual(["user", "agent", "system", "error"]);
    const input = t.host.querySelector("textarea");
    expect(input).not.toBeNull();
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set?.call(input, "why now?");
      input?.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { input?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); await Bun.sleep(20); });
    expect(t.host.querySelector('button[type="submit"]')).toBeNull();
    expect(t.host.textContent).toContain("Queued");
    expect(await t.calls.find((req) => req.method === "POST")?.json()).toEqual({ step: "build", text: "why now?" });
    await click(t.host, "Apply");
    expect(t.host.textContent).toContain("Slash commands are in the Arise tab");
    expect([...t.host.querySelectorAll("button")].some((button) => button.textContent === "Interrupt")).toBe(false);
    expect(t.calls.filter((req) => req.method === "POST").map((req) => new URL(req.url).pathname)).toEqual([
      "/api/quests/q/chat", "/api/quests/q/chat/apply",
    ]);
    await click(t.host, "Older messages");
    expect(t.calls.some((req) => new URL(req.url).searchParams.get("before") === "10")).toBe(true);
    await click(t.host, "Latest messages");
    expect(t.host.textContent).toContain("because");
  } finally {
    await t.close();
  }
});

test("large loaded history mounts only the newest bubbles and typing does not re-fetch history", async () => {
  const items = Array.from({ length: 10000 }, (_, n) => ({ ...page.items[1], id: String(n), text: `message ${n}` }));
  const t = await view({ ...page, items });
  try {
    expect(t.host.querySelectorAll('ol[aria-label="Agent chat messages"] > li').length).toBeLessThanOrEqual(100);
    expect(t.host.textContent).toContain("message 9999");
    expect(t.host.textContent).not.toContain("message 9899");
    const reads = t.calls.length;
    const input = t.host.querySelector("textarea");
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set?.call(input, "draft");
      input?.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(t.calls).toHaveLength(reads);
  } finally {
    await t.close();
  }
});

test("Enter sends the chat message while Shift+Enter and IME composition keep editing", async () => {
  const t = await view();
  try {
    const input = t.host.querySelector("textarea");
    if (!input) throw new Error("Missing textarea");
    await act(async () => {
      Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set?.call(input, "ship it");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const press = async (init: { shiftKey?: boolean; isComposing?: boolean }) => {
      await act(async () => { input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...init })); await Bun.sleep(20); });
    };
    await press({ shiftKey: true });
    await press({ isComposing: true });
    expect(t.calls.filter((req) => req.method === "POST")).toHaveLength(0);
    await press({});
    expect(await t.calls.find((req) => req.method === "POST")?.json()).toEqual({ step: "build", text: "ship it" });
  } finally {
    await t.close();
  }
});

test("empty and terminal histories remain readable and provider read errors are displayed", async () => {
  const empty = await view({ step: null, targets: [], items: [], before: null });
  expect(empty.host.textContent).toContain("No agent session");
  await empty.close();
  const terminal = await view(page, true);
  expect(terminal.host.textContent).toContain("Chat is closed");
  expect(terminal.host.querySelector('button[type="submit"]')).toBeNull();
  const input = terminal.host.querySelector("textarea");
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set?.call(input, "not allowed");
    input?.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { input?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  expect(terminal.calls.filter((req) => req.method === "POST")).toHaveLength(0);
  await terminal.close();
  const failed = await view(page, false, true);
  expect(failed.host.querySelector('[role="alert"]')?.textContent).toContain("offline");
  await failed.close();
});
