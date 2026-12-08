import { afterAll, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act, useRef, type ReactNode } from "react";
import { ScrollIndicator, scrollThumb } from "./ScrollIndicator";

const window = new Window({ url: "http://scroll-indicator.test" });
const originals = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({ window, document: window.document, HTMLElement: window.HTMLElement, KeyboardEvent: window.KeyboardEvent, Event: window.Event, IS_REACT_ACT_ENVIRONMENT: true })) {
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

async function mount(node: ReactNode) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(node));
  return { container, close: async () => { await act(async () => root.unmount()); container.remove(); } };
}

test("the scroll thumb tracks position and hides when nothing overflows", () => {
  expect(scrollThumb(0, 200, 200)).toBeNull();
  expect(scrollThumb(0, 1000, 0)).toBeNull();
  expect(scrollThumb(0, 1000, 200)).toEqual({ size: 40, offset: 0 });
  expect(scrollThumb(800, 1000, 200)).toEqual({ size: 40, offset: 160 });
  expect(scrollThumb(400, 1000, 200)).toEqual({ size: 40, offset: 80 });
  expect(scrollThumb(0, 100_000, 200)?.size).toBe(24);
  expect(scrollThumb(5000, 1000, 200)?.offset).toBe(160);
});

function Scrolled({ enabled }: { enabled: boolean }) {
  const target = useRef<HTMLDivElement>(null);
  return <div className="scroll-host"><div ref={target} data-target=""><p>Content</p></div><ScrollIndicator target={target} enabled={enabled} /></div>;
}

test("the scroll indicator shows while scrolling and only when the content overflows", async () => {
  const view = await mount(<Scrolled enabled />);
  try {
    const target = view.container.querySelector<HTMLElement>("[data-target]");
    const bar = view.container.querySelector<HTMLElement>("[data-scroll-indicator]");
    if (!target || !bar) throw new Error("Missing scroll indicator");
    expect(bar.dataset["overflow"]).toBe("none");
    Object.defineProperties(target, {
      clientHeight: { get: () => 200, configurable: true },
      scrollHeight: { get: () => 1000, configurable: true },
    });
    await act(async () => {
      target.scrollTop = 400;
      target.dispatchEvent(new Event("scroll"));
    });
    expect(bar.dataset["overflow"]).toBeUndefined();
    expect(bar.dataset["visible"]).toBe("");
    expect(bar.style.height).toBe("40px");
    expect(bar.style.transform).toBe("translateY(80px)");
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 1000)); });
    expect(bar.dataset["visible"]).toBeUndefined();
  } finally {
    await view.close();
  }
});
