import { afterAll, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { installScrollIndicator, scrollThumb, thumbPlacement } from "./scroll-indicator";

const window = new Window({ url: "http://scroll-indicator.test" });
const originals = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({ window, document: window.document, Event: window.Event })) {
  originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}
afterAll(async () => {
  for (const [key, descriptor] of originals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  await window.happyDOM.close();
});

function overflowing(node: HTMLElement, size: { height: number; scrollHeight: number; width: number; scrollWidth: number }) {
  Object.defineProperties(node, {
    clientHeight: { get: () => size.height, configurable: true },
    scrollHeight: { get: () => size.scrollHeight, configurable: true },
    clientWidth: { get: () => size.width, configurable: true },
    scrollWidth: { get: () => size.scrollWidth, configurable: true },
  });
}

function frame(): Promise<void> {
  return new Promise((resolve) => window.requestAnimationFrame(() => resolve()));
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

test("thumbs sit inside the scrolled box on both axes", () => {
  const node = document.createElement("div");
  overflowing(node, { height: 200, scrollHeight: 1000, width: 300, scrollWidth: 300 });
  node.scrollTop = 400;
  const box = { top: 10, left: 20, width: 300, height: 200 };
  expect(thumbPlacement(node, box, "y")).toEqual({ x: 315, y: 90, length: 40 });
  expect(thumbPlacement(node, box, "x")).toBeNull();
});

test("any scrolled element shows one shared indicator that fades after scrolling", async () => {
  const stop = installScrollIndicator(document);
  const node = document.createElement("div");
  document.body.append(node);
  try {
    overflowing(node, { height: 200, scrollHeight: 1000, width: 300, scrollWidth: 300 });
    node.scrollTop = 400;
    node.dispatchEvent(new Event("scroll"));
    await frame();
    const bars = document.querySelectorAll<HTMLElement>("[data-scroll-indicator]");
    expect(bars).toHaveLength(1);
    const bar = bars[0];
    expect(bar?.dataset["scrollIndicator"]).toBe("y");
    expect(bar?.dataset["visible"]).toBe("");
    expect(bar?.dataset["overflow"]).toBeUndefined();
    expect(bar?.style.height).toBe("40px");
    expect(bar?.style.transform).toBe("translate(295px, 80px)");
    await new Promise((resolve) => setTimeout(resolve, 1000));
    expect(bar?.dataset["visible"]).toBeUndefined();
  } finally {
    stop();
    node.remove();
  }
  expect(document.querySelectorAll("[data-scroll-indicator]")).toHaveLength(0);
});

test("a nested indicator stays in its stacking layer and clips to its overflow ancestor", async () => {
  const stop = installScrollIndicator(document);
  const parent = document.createElement("div");
  parent.style.overflowX = "hidden";
  parent.style.overflowY = "hidden";
  parent.style.isolation = "isolate";
  overflowing(parent, { height: 100, scrollHeight: 100, width: 300, scrollWidth: 300 });
  parent.getBoundingClientRect = () => new window.DOMRect(0, 0, 300, 100);
  const node = document.createElement("div");
  overflowing(node, { height: 200, scrollHeight: 1000, width: 300, scrollWidth: 300 });
  node.getBoundingClientRect = () => new window.DOMRect(0, -10, 300, 200);
  parent.append(node);
  document.body.append(parent);
  try {
    node.dispatchEvent(new Event("scroll"));
    await frame();
    const bar = parent.querySelector<HTMLElement>("[data-scroll-indicator='y']");
    expect(bar?.parentElement).toBe(parent);
    expect(bar?.style.height).toBe("30px");
    expect(bar?.style.transform).toBe("translate(295px, 0px)");
    node.scrollTop = 800;
    node.dispatchEvent(new Event("scroll"));
    await frame();
    expect(bar?.dataset["overflow"]).toBe("none");
  } finally {
    stop();
    parent.remove();
  }
});

test("indicators inside an open dialog render in the dialog layer", async () => {
  const stop = installScrollIndicator(document);
  const dialog = document.createElement("dialog");
  dialog.setAttribute("open", "");
  const node = document.createElement("div");
  dialog.append(node);
  document.body.append(dialog);
  try {
    overflowing(node, { height: 100, scrollHeight: 100, width: 100, scrollWidth: 400 });
    node.dispatchEvent(new Event("scroll"));
    await frame();
    expect(dialog.querySelector("[data-scroll-indicator='x']")).not.toBeNull();
    expect(dialog.querySelector("[data-scroll-indicator='y']")).toBeNull();
  } finally {
    stop();
    dialog.remove();
  }
});
