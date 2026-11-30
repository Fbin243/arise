import { afterAll, afterEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import { ChannelPipelines } from "./ChannelPipelines";

const window = new Window({ url: "http://channel-pipelines.test" });
const original = new Map<string, PropertyDescriptor | undefined>();
const copied: string[] = [];
Object.defineProperty(window.navigator, "clipboard", {
  configurable: true,
  value: { writeText: async (text: string) => void copied.push(text) },
});
for (const [key, value] of Object.entries({
  window,
  document: window.document,
  navigator: window.navigator,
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

async function render(count: number) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  cleanup = () => {
    root.unmount();
    container.remove();
  };
  const channels = Array.from({ length: count }, (_, index) => ({ id: `c${String(index)}`, pipeline: "triage" }));
  await act(async () => root.render(<ChannelPipelines channels={channels} />));
  return container;
}

test("marks channel pipelines deprecated and copies an equivalent route", async () => {
  const container = await render(2);
  expect(container.textContent).toContain("deprecated");
  expect(container.textContent).toContain("c0 → triage");
  const button = container.querySelector<HTMLButtonElement>("button");
  await act(async () => button?.click());
  expect(copied).toEqual(["- id: c0\n  match: { channel: c0 }\n  pipeline: triage\n"]);
});

test("windows a large list of channel pipelines", async () => {
  const container = await render(2000);
  expect(container.querySelectorAll("li").length).toBeLessThan(100);
});
