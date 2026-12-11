import { afterAll, afterEach, expect, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Window } from "happy-dom";
import { act, useState, type ReactNode } from "react";
import type { Quest } from "../api";
import { QuestAlerts } from "./QuestAlerts";
import { PromptArea } from "./PromptArea";
import { TOAST_LIFETIME, ToastProvider } from "./Toast";

const window = new Window({ url: "http://quest-alerts.test/#/quests" });
const previous = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({ window, document: window.document, HTMLElement: window.HTMLElement, Event: window.Event, KeyboardEvent: window.KeyboardEvent, IS_REACT_ACT_ENVIRONMENT: true })) {
  previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}
const { createRoot } = await import("react-dom/client");
const container = document.createElement("div");
document.body.append(container);
let cleanup = () => undefined;

afterEach(async () => {
  await act(async () => cleanup());
  window.location.hash = "#/quests";
  window.localStorage.clear();
});

afterAll(async () => {
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  await window.happyDOM.close();
});

const quest = (over: Partial<Quest>): Quest => ({
  id: "q1", repoId: "r", title: "Fix login", branch: null, slug: null, stage: "build", activity: "idle",
  status: "needs_input", lane: "needs_you", needsHumanReason: "approve the plan", worktree: null, pause: null,
  progress: [], labels: {}, facts: {}, plan: null, fixLoops: 0, costUsd: 0, createdAt: 0, startedAt: 0, updatedAt: Date.now(),
  ...over,
});

async function render(node: ReactNode, quests: Quest[] = []) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } } });
  client.setQueryData(["quests"], quests);
  const root = createRoot(container);
  cleanup = () => { root.unmount(); };
  await act(async () => root.render(<QueryClientProvider client={client}><ToastProvider>{node}</ToastProvider></QueryClientProvider>));
  return client;
}

function buttonNamed(label: string): HTMLButtonElement | undefined {
  return [...container.querySelectorAll("button")].find((button) => (button.getAttribute("aria-label") ?? button.textContent) === label);
}

test("notifications use a bell with an unread badge and toggle their history", async () => {
  await render(<QuestAlerts />, [quest({})]);
  const button = buttonNamed("Notifications (1)");
  expect(button?.querySelector("svg.lucide-bell")).not.toBeNull();
  expect(button?.querySelector("span")?.textContent).toBe("1");
  expect(button?.getAttribute("aria-expanded")).toBe("false");
  await act(async () => button?.click());
  expect(button?.getAttribute("aria-expanded")).toBe("true");
  expect(container.querySelectorAll("article")).toHaveLength(1);
  await act(async () => button?.click());
  expect(button?.getAttribute("aria-expanded")).toBe("false");
  expect(container.querySelectorAll("article")).toHaveLength(0);
});

test("the bell has no badge when there are no unread notifications", async () => {
  await render(<QuestAlerts />);
  const button = buttonNamed("Notifications (0)");
  expect(button).toBeDefined();
  expect(button?.querySelector("svg")).not.toBeNull();
  expect(button?.querySelector("span")).toBeNull();
});

test("stuck quests raise a 30 second toast that opens the quest", async () => {
  expect(TOAST_LIFETIME.attention).toBe(30_000);
  const client = await render(<QuestAlerts />, [quest({}), quest({ id: "q2", lane: "working", status: "working", needsHumanReason: null })]);
  const alert = container.querySelector('[role="alert"]');
  expect(alert?.textContent).toContain("Fix login");
  expect(alert?.textContent).toContain("Needs you: approve the plan");
  expect(container.querySelectorAll('[role="alert"]')).toHaveLength(1);
  await act(async () => { client.setQueryData(["quests"], [quest({ updatedAt: Date.now() + 5 })]); });
  expect(container.querySelectorAll('[role="alert"]')).toHaveLength(1);
  await act(async () => { buttonNamed("Open quest")?.click(); });
  expect(window.location.hash).toContain("q1");
});

test("a burst of stuck quests is summarised", async () => {
  const quests = Array.from({ length: 5 }, (_, i) => quest({ id: `q${i}`, title: `Quest ${i}` }));
  await render(<QuestAlerts />, quests);
  const alerts = [...container.querySelectorAll('[role="alert"]')];
  expect(alerts).toHaveLength(4);
  expect(alerts.at(-1)?.textContent).toContain("2 more notifications");
  await act(async () => { buttonNamed("View notifications")?.click(); });
  expect(container.querySelectorAll("article")).toHaveLength(5);
  expect(container.textContent).toContain("Quest 4");
});

test("dismissed events remain in history and do not notify again after remount or recovery", async () => {
  const client = await render(<QuestAlerts />, [quest({})]);
  await act(async () => { buttonNamed("Dismiss")?.click(); });
  expect(buttonNamed("Notifications (0)")).toBeDefined();
  expect(buttonNamed("Notifications (0)")?.querySelector("span")).toBeNull();
  await act(async () => { client.setQueryData(["quests"], []); });
  await act(async () => { client.setQueryData(["quests"], [quest({})]); });
  await act(async () => cleanup());
  await render(<QuestAlerts />, [quest({})]);
  expect(container.querySelectorAll('[role="alert"]')).toHaveLength(0);
  await act(async () => { buttonNamed("Notifications (0)")?.click(); });
  expect(container.querySelector("article")?.textContent).toContain("Fix login");
  expect(container.querySelector("article")?.textContent).toContain("Read");
});

test("a distinct event on the same quest produces a new notification", async () => {
  const client = await render(<QuestAlerts />, [quest({})]);
  await act(async () => { client.setQueryData(["quests"], [quest({ needsHumanReason: "a different failure" })]); });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
  expect(buttonNamed("Notifications (2)")).toBeDefined();
  expect(buttonNamed("Notifications (2)")?.querySelector("span")?.textContent).toBe("2");
});

test("large history mounts only one page and retains access to the last notification", async () => {
  const quests = Array.from({ length: 10_000 }, (_, i) => quest({ id: `q${i}`, title: `Quest ${i}` }));
  await render(<QuestAlerts />, quests);
  expect(container.querySelectorAll("article")).toHaveLength(0);
  expect(buttonNamed("Notifications (10000)")?.querySelector("span")?.textContent).toBe("99+");
  await act(async () => { buttonNamed("Notifications (10000)")?.click(); });
  expect(container.querySelectorAll("article").length).toBeLessThanOrEqual(100);
  const lastPage = [...container.querySelectorAll("a")].find((element) => element.textContent === "1000");
  expect(lastPage).toBeDefined();
  await act(async () => lastPage?.click());
  expect(container.querySelectorAll("article").length).toBeLessThanOrEqual(100);
  expect(container.textContent).toContain("Quest 9999");
});

function Prompt({ onSend, submitDisabled = false }: { onSend: (text: string) => void; submitDisabled?: boolean }) {
  const [text, setText] = useState("");
  return <form onSubmit={(event) => { event.preventDefault(); onSend(text); }}><PromptArea value={text} onChange={setText} label="Steer the agent" submitDisabled={submitDisabled} /></form>;
}

test("prompt area sends with plain Enter and keeps Shift+Enter, IME and modified newlines safe", async () => {
  const sent: string[] = [];
  await render(<Prompt onSend={(text) => sent.push(text)} />);
  const area = container.querySelector("textarea");
  if (!area) throw new Error("Missing textarea");
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set?.call(area, "first\nsecond");
    area.dispatchEvent(new Event("input", { bubbles: true }));
  });
  for (const init of [{ shiftKey: true }, { altKey: true }, { isComposing: true }, { keyCode: 229 }, { metaKey: true, shiftKey: true }]) {
    const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...init });
    await act(async () => { area.dispatchEvent(event); });
    expect(event.defaultPrevented).toBe(false);
    expect(sent).toEqual([]);
  }
  await act(async () => { area.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  expect(sent).toEqual(["first\nsecond"]);
});

test("empty or blocked composers never submit on Enter and preserve an editable draft", async () => {
  const sent: string[] = [];
  await render(<Prompt onSend={(text) => sent.push(text)} />);
  const empty = container.querySelector("textarea");
  if (!empty) throw new Error("Missing textarea");
  await act(async () => { empty.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  expect(sent).toEqual([]);
  await act(async () => cleanup());
  await render(<Prompt submitDisabled onSend={(text) => sent.push(text)} />);
  const area = container.querySelector("textarea");
  if (!area) throw new Error("Missing blocked textarea");
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set?.call(area, "still drafting");
    area.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => { area.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  expect(sent).toEqual([]);
  expect(area.value).toBe("still drafting");
  expect(area.disabled).toBe(false);
});
