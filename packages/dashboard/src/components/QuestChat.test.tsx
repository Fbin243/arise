import { afterAll, expect, test } from "bun:test";
import { createApiClient } from "@arise/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Window } from "happy-dom";
import { act } from "react";
import { setHttpClient } from "../api";
import { quest } from "../pages/quest-detail-fixture";
import { QuestChat } from "./QuestChat";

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

const chat = { step: "build", targets: [{ step: "build", agent: "worker", canApply: false }], before: null, items: [
  { id: "1", kind: "chat.user", text: "why?", detail: "", ts: 1, cursor: 1 },
  { id: "2", kind: "chat.reply", text: "because", detail: "", ts: 2, cursor: 2 },
] };

async function mount(stuck: boolean) {
  const calls: string[] = [];
  setHttpClient(createApiClient("http://quest-chat.test", (input, init) => {
    const request = new Request(input, init);
    const path = new URL(request.url).pathname;
    calls.push(path);
    return Promise.resolve(Response.json(path.endsWith("/doctor") ? [] : chat));
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const finding = { reason: "gate" as const, detail: "waiting on review", step: null, evidence: [], count: 1, key: "k" };
  const data = stuck ? { ...quest, doctor: { stuck: [finding], reminders: [] } } : quest;
  await act(async () => root.render(<QueryClientProvider client={client}><QuestChat quest={data} /></QueryClientProvider>));
  const click = async (selector: string) => {
    const button = [...document.querySelectorAll<HTMLButtonElement>("button")].find((item) => item.matches(selector) || item.textContent === selector);
    if (!button) throw new Error(`Missing ${selector}`);
    await act(async () => { button.click(); await Bun.sleep(20); });
  };
  const dialog = () => document.querySelector<HTMLElement>('[role="dialog"][aria-label="Quest chat"]');
  return { calls, click, dialog, close: async () => { await act(async () => root.unmount()); client.clear(); host.remove(); } };
}

test("the chat bubble opens one window that switches between agent chat and diagnose without polling while closed", async () => {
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
    await t.click("Diagnose");
    expect(document.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe("Diagnose");
    expect(t.calls.at(-1)).toBe("/api/quests/q/doctor");
    await t.click('[aria-label="Close quest chat"]');
    expect(t.dialog()?.hidden).toBe(true);
    expect(document.querySelector('[aria-label="Close quest chat"]')).toBeNull();
  } finally {
    await t.close();
  }
});

test("stuck quests badge the bubble and open in diagnose mode", async () => {
  const t = await mount(true);
  try {
    expect(document.querySelector('[aria-label="Open quest chat"]')?.getAttribute("title")).toContain("1 stuck finding");
    await t.click('[aria-label="Open quest chat"]');
    expect(document.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toContain("Diagnose");
    expect(document.querySelector('ol[aria-label="Doctor messages"] > li[data-side="error"]')?.textContent).toContain("waiting on review");
  } finally {
    await t.close();
  }
});
