import { afterAll, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import { nearTranscriptTail, restoreTranscriptAnchor, transcriptAnchor, useTranscriptFollow } from "./transcript-follow";

const window = new Window();
const originals = new Map<string, PropertyDescriptor | undefined>();
const observers = new Set<FixtureObserver>();
class FixtureObserver {
  constructor(readonly callback: ResizeObserverCallback) {}
  observe() { observers.add(this); }
  unobserve() { observers.delete(this); }
  disconnect() { observers.delete(this); }
}
for (const [key, value] of Object.entries({ window, document: window.document, HTMLElement: window.HTMLElement, ResizeObserver: FixtureObserver, IS_REACT_ACT_ENVIRONMENT: true })) {
  originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}
const { createRoot } = await import("react-dom/client");
afterAll(async () => {
  for (const [key, descriptor] of originals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  await window.happyDOM.close();
});

test("tail proximity and stable entry offsets use committed layout, not entry counts", () => {
  expect(nearTranscriptTail({ scrollHeight: 1000, clientHeight: 200, scrollTop: 790 })).toBe(true);
  expect(nearTranscriptTail({ scrollHeight: 1000, clientHeight: 200, scrollTop: 500 })).toBe(false);
  const view = document.createElement("div");
  const entry = document.createElement("div");
  entry.dataset["logAnchor"] = "turn:4";
  view.append(entry);
  let top = 20;
  entry.getBoundingClientRect = () => new window.DOMRect(0, top, 1, 40);
  const anchor = transcriptAnchor(view);
  expect(anchor).toEqual({ key: "turn:4", offset: 20 });
  top = 120;
  if (!anchor) throw new Error("Missing anchor");
  restoreTranscriptAnchor(view, anchor);
  expect(view.scrollTop).toBe(100);
});

test("initial mount, same-entry growth, pause and jump track the local viewport and disconnect observers", async () => {
  let height = 1000;
  function Harness() {
    const follow = useTranscriptFollow();
    return <><button type="button" onClick={follow.jump}>{follow.following ? "Following" : "Jump to latest"}</button>
      <div onScroll={follow.scroll} ref={(node) => {
        follow.viewport.current = node;
        if (node) {
          Object.defineProperty(node, "scrollHeight", { configurable: true, get: () => height });
          Object.defineProperty(node, "clientHeight", { configurable: true, value: 200 });
        }
      }}><div ref={follow.content}>output</div></div></>;
  }
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    await act(async () => root.render(<Harness />));
    const viewport = container.querySelector("div");
    if (!viewport) throw new Error("Missing viewport");
    expect(viewport.scrollTop).toBe(1000);
    height = 1500;
    await act(async () => { for (const observer of observers) observer.callback([], observer); });
    expect(viewport.scrollTop).toBe(1500);
    viewport.scrollTop = 200;
    await act(async () => Reflect.apply(viewport.dispatchEvent, viewport, [new window.Event("scroll", { bubbles: true })]));
    expect(container.textContent).toContain("Jump to latest");
    height = 2000;
    await act(async () => { for (const observer of observers) observer.callback([], observer); });
    expect(viewport.scrollTop).toBe(200);
    await act(async () => container.querySelector("button")?.click());
    expect(viewport.scrollTop).toBe(2000);
  } finally {
    await act(async () => root.unmount());
  }
  expect(observers.size).toBe(0);
});
