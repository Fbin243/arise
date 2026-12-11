import { afterAll, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act, useContext, useSyncExternalStore } from "react";
import { TranscriptNavigation, TranscriptViewport } from "./TranscriptViewport";

const window = new Window({ url: "http://viewport.test" });
const frames = new Map<number, FrameRequestCallback>();
let sequence = 0;
const originals = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({ window, document: window.document, HTMLElement: window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })) {
  originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}
Object.defineProperties(window, {
  requestAnimationFrame: { value: (callback: FrameRequestCallback) => { frames.set(++sequence, callback); return sequence; } },
  cancelAnimationFrame: { value: (id: number) => frames.delete(id) },
});
const { createRoot } = await import("react-dom/client");
afterAll(async () => {
  for (const [key, descriptor] of originals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  await window.happyDOM.close();
});

async function frame() {
  await act(async () => {
    const pending = [...frames.values()];
    frames.clear();
    for (const callback of pending) callback(0);
  });
}

test("small scrolls near the tail are not snapped back and the jump button overlays the viewport", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<TranscriptViewport open live={false}><p>Logs</p></TranscriptViewport>));
  const viewport = container.querySelector<HTMLElement>("[aria-label='Transcript output']");
  if (!viewport) throw new Error("Missing transcript viewport");
  Object.defineProperties(viewport, {
    clientHeight: { get: () => 200, configurable: true },
    scrollHeight: { get: () => 1000, configurable: true },
  });
  const jump = () => [...container.querySelectorAll("button")].find((button) => button.textContent === "Jump to latest");
  const scroll = async (top: number) => {
    await act(async () => {
      viewport.scrollTop = top;
      const event = document.createEvent("Event");
      event.initEvent("scroll", false, false);
      viewport.dispatchEvent(event);
    });
    await frame();
  };
  try {
    await frame();
    expect(viewport.scrollTop).toBe(800);
    for (const top of [795, 790, 785]) {
      await scroll(top);
      expect(viewport.scrollTop).toBe(top);
      expect(jump()).toBeUndefined();
    }
    await scroll(700);
    expect(viewport.scrollTop).toBe(700);
    const button = jump();
    expect(button?.classList.contains("absolute")).toBe(true);
    expect(viewport.contains(button ?? null)).toBe(false);
    expect(viewport.parentElement?.contains(button ?? null)).toBe(true);
    expect(viewport.parentElement?.classList.contains("isolate")).toBe(true);
    expect(viewport.classList.contains("isolate")).toBe(true);
    expect(viewport.className).not.toContain("scrollbar-gutter");
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});

function placed(element: HTMLElement, top: () => number, height: number) {
  Object.defineProperty(element, "getBoundingClientRect", {
    configurable: true,
    value: () => ({ top: top(), bottom: top() + height, height, left: 0, right: 100, width: 100, x: 0, y: top(), toJSON: () => ({}) }),
  });
}

test("scrolling across log groups updates only the readers of the reading group", async () => {
  const renders = { context: 0 };
  const reading: string[] = [];
  function ContextReader() {
    useContext(TranscriptNavigation);
    renders.context += 1;
    return null;
  }
  function Group({ id }: { id: string }) {
    const navigation = useContext(TranscriptNavigation);
    const active = useSyncExternalStore(navigation?.subscribeReading ?? (() => () => undefined), () => navigation?.isReading(id) ?? false);
    if (active) reading.push(id);
    return <span data-transcript-anchor="summary">{id}</span>;
  }
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<TranscriptViewport open live={false}>
    <ContextReader />
    <ol data-transcript-turns="">{["a", "b"].map((id) => <li key={id} data-transcript-turn={id}><Group id={id} /></li>)}</ol>
  </TranscriptViewport>));
  const viewport = container.querySelector<HTMLElement>("[aria-label='Transcript output']");
  if (!viewport) throw new Error("Missing transcript viewport");
  Object.defineProperties(viewport, {
    clientHeight: { get: () => 200, configurable: true },
    scrollHeight: { get: () => 1000, configurable: true },
  });
  placed(viewport, () => 0, 200);
  for (const [index, turn] of [...container.querySelectorAll<HTMLElement>("[data-transcript-turn]")].entries()) {
    const top = () => index * 500 - viewport.scrollTop;
    placed(turn, top, 500);
    const anchor = turn.querySelector<HTMLElement>("[data-transcript-anchor]");
    if (anchor) placed(anchor, top, 20);
  }
  const scroll = async (top: number) => {
    await act(async () => {
      viewport.scrollTop = top;
      const event = document.createEvent("Event");
      event.initEvent("scroll", false, false);
      viewport.dispatchEvent(event);
    });
    await frame();
  };
  try {
    await frame();
    await scroll(0);
    const settled = renders.context;
    expect(reading.at(-1)).toBe("a");
    await scroll(490);
    await scroll(500);
    expect(reading.at(-1)).toBe("b");
    expect(renders.context).toBe(settled);
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
