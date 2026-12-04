import { afterAll, afterEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import { getSettings, resetSettings, setKeys } from "../../settings-store";
import { KeymapSection } from "./KeymapSection";

const window = new Window({ url: "http://keymap.test" });
const original = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  window, document: window.document, Node: window.Node, Element: window.Element, HTMLElement: window.HTMLElement,
  HTMLButtonElement: window.HTMLButtonElement, Event: window.Event, KeyboardEvent: window.KeyboardEvent, IS_REACT_ACT_ENVIRONMENT: true,
})) {
  original.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}
const { createRoot } = await import("react-dom/client");
let cleanup = () => undefined;
afterEach(async () => {
  await act(async () => { cleanup(); resetSettings(); });
  cleanup = () => undefined;
});
afterAll(async () => {
  for (const [key, descriptor] of original) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  await window.happyDOM.close();
});

async function render() {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  cleanup = () => { root.unmount(); container.remove(); };
  await act(async () => root.render(<KeymapSection />));
  return container;
}

function button(container: Element, label: string): HTMLButtonElement {
  const found = container.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`);
  if (!found) throw new Error(`Missing ${label}`);
  return found;
}

async function record(target: HTMLButtonElement, chords: KeyboardEventInit[]) {
  await act(async () => target.click());
  for (const init of chords) {
    await act(async () => { target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init })); });
  }
}

test("adds, rebinds and removes several keys of one action", async () => {
  const container = await render();
  expect(button(container, "Rebind Previous page visited: shift+h")).not.toBeNull();
  expect(button(container, "Rebind Previous page visited: ctrl+o")).not.toBeNull();
  await record(button(container, "Add key for Previous page visited"), [{ key: "x" }, { key: "y" }, { key: "z" }]);
  expect(getSettings().keymap["history.back"]).toEqual(["shift+h", "ctrl+o", "x y z"]);
  await record(button(container, "Rebind Previous page visited: x y z"), [{ key: "b", altKey: true }, { key: "c" }, { key: "d" }]);
  expect(getSettings().keymap["history.back"]).toEqual(["shift+h", "ctrl+o", "alt+b c d"]);
  await act(async () => button(container, "Remove alt+b c d from Previous page visited").click());
  expect("history.back" in getSettings().keymap).toBe(false);
  await act(async () => button(container, "Remove ctrl+o from Previous page visited").click());
  expect(getSettings().keymap["history.back"]).toEqual(["shift+h"]);
});

test("rejects a conflicting key and resets an action", async () => {
  const container = await render();
  await record(button(container, "Add key for Previous page visited"), [{ key: "q" }, { key: "w" }, { key: "e" }]);
  await record(button(container, "Add key for Next page visited"), [{ key: "q" }, { key: "w" }, { key: "e" }]);
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("q w e conflicts with");
  expect("history.forward" in getSettings().keymap).toBe(false);
  await act(async () => setKeys("history.back", ["ctrl+l"]));
  await act(async () => setKeys("history.forward", ["shift+h"]));
  const resets = Array.from(container.querySelectorAll("button")).filter((b) => b.textContent === "Reset" && !b.disabled);
  expect(resets).toHaveLength(2);
  await act(async () => resets[0]?.click());
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("Default keys conflict with");
  await act(async () => resets[1]?.click());
  await act(async () => resets[0]?.click());
  expect(getSettings().keymap).toEqual({});
});

test("cancels recording on Escape and resets every key", async () => {
  const container = await render();
  await record(button(container, "Add key for Previous page visited"), [{ key: "Escape" }]);
  expect("history.back" in getSettings().keymap).toBe(false);
  await act(async () => setKeys("help", []));
  const resetAll = Array.from(container.querySelectorAll("button")).find((b) => b.textContent === "Reset all keys");
  expect(resetAll?.disabled).toBe(false);
  await act(async () => resetAll?.click());
  expect(getSettings().keymap).toEqual({});
});
