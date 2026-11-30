import { afterAll, afterEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import type { ChannelTarget } from "../api";
import { ChannelTargetList, targetText } from "./ChannelTargets";

const window = new Window({ url: "http://targets.test" });
const original = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  window,
  document: window.document,
  Event: window.Event,
  HTMLElement: window.HTMLElement,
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

async function render(targets: ChannelTarget[], query = "") {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  cleanup = () => {
    root.unmount();
    container.remove();
  };
  await act(async () => root.render(<ChannelTargetList targets={targets} query={query} />));
  return container;
}

const local: ChannelTarget = { id: "local", kind: "local", owner: null, running: true, receives: false, broadcast: false };
const chat: ChannelTarget = { id: "chat", kind: "integration", owner: "chat", running: false, receives: false, broadcast: true };

test("lists built in and integration channels without edit controls", async () => {
  const container = await render([local, chat]);
  expect(container.textContent).toContain("read only");
  expect(container.textContent).toContain("not running");
  expect(container.textContent).toContain("send only");
  const labels = [...container.querySelectorAll("button")].map((button) => button.textContent);
  expect(labels).toEqual(["Open integrations"]);
  expect(container.querySelector('[aria-label^="Edit"]')).toBeNull();
});

test("renders nothing without targets and filters by the search text", async () => {
  expect((await render([])).textContent).toBe("");
  await act(async () => cleanup());
  const container = await render([local, chat], "chat");
  expect(container.querySelectorAll("li")).toHaveLength(1);
  expect(targetText(chat)).toContain("not running");
});

test("windows 2000 targets to one page", async () => {
  const many = Array.from({ length: 2000 }, (_, index): ChannelTarget => ({ ...chat, id: `c${String(index)}` }));
  const container = await render(many);
  expect(container.querySelectorAll("li").length).toBeLessThanOrEqual(25 + 30);
  expect(container.querySelectorAll("li").length).toBeLessThan(100);
});
