import { afterAll, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act, type ReactNode } from "react";
import { ResizeHandle, resizeValue, type ResizeLimits } from "./ResizeHandle";

const window = new Window({ url: "http://resize.test" });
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

function press(target: Element | null, key: string) {
  return act(async () => { target?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); });
}

test("resize values stay within the limits even when the room is smaller than the minimum", () => {
  expect(resizeValue(-10, 180, 600)).toBe(180);
  expect(resizeValue(1000, 180, 600)).toBe(600);
  expect(resizeValue(250.4, 180, 600)).toBe(250);
  expect(resizeValue(500, 180, 100)).toBe(180);
});

test("keyboard resizing grows in the handle's direction, clamps to min and max and commits", async () => {
  let limits: ResizeLimits = { size: 300, min: 200, max: 400, vertical: false };
  const applied: number[] = [];
  const committed: number[] = [];
  const view = await mount(<ResizeHandle label="Resize sidebar" controls="sidebar" grow={1}
    limits={() => limits} apply={(size) => { applied.push(size); limits = { ...limits, size }; }} onCommit={(size) => committed.push(size)} />);
  try {
    const handle = view.container.querySelector("[role=separator]");
    await press(handle, "ArrowRight");
    await press(handle, "ArrowLeft");
    await press(handle, "ArrowLeft");
    await press(handle, "End");
    await press(handle, "Home");
    await press(handle, "Enter");
    expect(applied).toEqual([324, 300, 276, 400, 200]);
    expect(committed).toEqual(applied);
    expect(handle?.getAttribute("aria-valuenow")).toBe("200");
    expect(handle?.getAttribute("aria-valuemax")).toBe("400");
    expect(handle?.getAttribute("aria-orientation")).toBe("vertical");
  } finally {
    await view.close();
  }
});

test("a handle on the left of its pane grows the pane when moved left and ignores missing panes", async () => {
  let limits: ResizeLimits | null = { size: 300, min: 200, max: 500, vertical: false };
  const applied: number[] = [];
  const view = await mount(<ResizeHandle label="Resize file pane" controls="file" grow={-1}
    limits={() => limits} apply={(size) => { applied.push(size); }} />);
  try {
    const handle = view.container.querySelector("[role=separator]");
    await press(handle, "ArrowLeft");
    limits = null;
    await press(handle, "ArrowLeft");
    expect(applied).toEqual([324]);
  } finally {
    await view.close();
  }
});
