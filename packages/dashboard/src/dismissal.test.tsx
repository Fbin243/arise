import { afterAll, afterEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act, useEffect, useRef, useState, type ReactNode } from "react";
import { startDismissals } from "./dismissal";
import { useDismissLayer } from "./use-dismiss-layer";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { Dropdown } from "./components/Dropdown";
import { IconTooltip } from "./components/IconTooltip";
import { IconButton } from "./components/IconButton";
import { ShortcutRecorder } from "./components/settings/ShortcutRecorder";
import { tooltipBindings } from "./tooltip";
import { DEFAULT_SETTINGS } from "./settings";
import { resetSettings, updateSettings } from "./settings-store";

const window = new Window({ url: "http://dismiss.test" });
const original = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  window, document: window.document, Node: window.Node, Element: window.Element, HTMLElement: window.HTMLElement,
  HTMLInputElement: window.HTMLInputElement, HTMLTextAreaElement: window.HTMLTextAreaElement, HTMLSelectElement: window.HTMLSelectElement,
  MutationObserver: window.MutationObserver, Event: window.Event, KeyboardEvent: window.KeyboardEvent, IS_REACT_ACT_ENVIRONMENT: true,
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

function App({ children }: { children: ReactNode }) {
  useEffect(startDismissals, []);
  return children;
}

async function render(node: ReactNode) {
  document.documentElement.setAttribute("data-motion", "reduce");
  await act(async () => cleanup());
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  cleanup = () => { root.unmount(); container.remove(); };
  await act(async () => root.render(<App>{node}</App>));
  return container;
}

async function key(target: Element | Document, options: KeyboardEventInit = { key: "c", ctrlKey: true }) {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...options });
  await act(async () => { target.dispatchEvent(event); });
  return event;
}

async function pointer(target: Element, type: string, x = 20, y = 20) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(event, { clientX: { value: x }, clientY: { value: y }, button: { value: 0 } });
  await act(async () => { target.dispatchEvent(event); });
}

function Dialog({ nested = false }: { nested?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(true);
  const [confirm, setConfirm] = useState(nested);
  useDismissLayer(open, ref, () => setOpen(false));
  return open && <dialog ref={ref} open aria-label="Parent">
    <input aria-label="Profile name" defaultValue="Personal" />
    <Dropdown label="Method" value="one" options={[{ value: "one", label: "One" }, { value: "two", label: "Two" }]} onChange={() => undefined} />
    <button type="button" onClick={() => setConfirm(true)}>Confirm</button>
    {confirm && <ConfirmDialog title="Child" confirmLabel="Delete" onCancel={() => setConfirm(false)} onConfirm={() => setConfirm(false)} />}
  </dialog>;
}

test("Ctrl+C is Escape in selected text and while shortcuts are off; Cmd+C and modified chords are not intercepted", async () => {
  const container = await render(<textarea defaultValue="Keep this text" />);
  const field = container.querySelector("textarea");
  if (!field) throw new Error("Missing field");
  await act(async () => { updateSettings({ shortcutsEnabled: false }); field.focus(); field.select(); });
  for (const options of [{ key: "c", metaKey: true }, { key: "c", ctrlKey: true, shiftKey: true }, { key: "c", ctrlKey: true, isComposing: true }]) {
    expect((await key(field, options)).defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(field);
  }
  expect((await key(field)).defaultPrevented).toBe(true);
  expect(document.activeElement).not.toBe(field);
  expect(field.value).toBe("Keep this text");
  const button = document.createElement("button");
  button.setAttribute("data-shortcut-action", "close");
  expect(tooltipBindings(button, { ...DEFAULT_SETTINGS, shortcutsEnabled: false })).toEqual(["Escape", "ctrl+c"]);
});

test("a single Escape or Ctrl+C closes a dialog from an input without changing the field", async () => {
  const container = await render(<Dialog />);
  const field = container.querySelector("input");
  if (!field) throw new Error("Missing field");
  await act(async () => field.focus());
  expect((await key(field)).defaultPrevented).toBe(true);
  expect(container.querySelector("dialog")).toBeNull();
  await render(<Dialog />);
  expect((await key(document, { key: "Escape" })).defaultPrevented).toBe(true);
  expect(document.querySelector("dialog")).toBeNull();
});

test("nested confirmation closes before its parent, including when both mounted together", async () => {
  const container = await render(<Dialog nested />);
  expect(container.querySelectorAll("dialog")).toHaveLength(2);
  await key(document);
  expect(container.querySelectorAll("dialog")).toHaveLength(1);
  expect(container.querySelector("dialog")?.getAttribute("aria-label")).toBe("Parent");
  await key(document);
  expect(container.querySelector("dialog")).toBeNull();
});

test("dialog light dismiss ignores padding, inside-to-outside drags and cancelled pointers; only a backdrop click closes", async () => {
  const container = await render(<Dialog />);
  const dialog = container.querySelector("dialog");
  const field = container.querySelector("input");
  if (!dialog || !field) throw new Error("Missing dialog");
  Object.defineProperty(dialog, "getBoundingClientRect", { value: () => ({ left: 100, right: 300, top: 100, bottom: 300 }) });
  await pointer(dialog, "pointerdown", 110, 110);
  await pointer(dialog, "click", 110, 110);
  expect(dialog.isConnected).toBe(true);
  await pointer(field, "pointerdown", 150, 150);
  await pointer(dialog, "click");
  expect(dialog.isConnected).toBe(true);
  await pointer(dialog, "pointerdown");
  await pointer(dialog, "pointercancel");
  await pointer(dialog, "click");
  expect(dialog.isConnected).toBe(true);
  await pointer(dialog, "pointerdown");
  await pointer(dialog, "click");
  expect(dialog.isConnected).toBe(false);
});

test("dropdown dismisses before the parent on Ctrl+C, restores its trigger and outside pointer closes only the menu", async () => {
  const container = await render(<Dialog />);
  const trigger = container.querySelector<HTMLButtonElement>('[role="combobox"]');
  if (!trigger) throw new Error("Missing dropdown");
  await act(async () => trigger.click());
  expect(trigger.getAttribute("aria-expanded")).toBe("true");
  await key(trigger);
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  expect(container.querySelector("dialog")).not.toBeNull();
  await act(async () => trigger.click());
  await pointer(container.querySelector("input") ?? trigger, "pointerdown");
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  expect(container.querySelector("dialog")).not.toBeNull();
});

test("Ctrl+C dismisses a tooltip first and cancels shortcut recording like Escape without committing", async () => {
  const recorded: string[] = [];
  const container = await render(<><Dialog /><IconTooltip /><IconButton icon="users" label="Models" />
    <ShortcutRecorder name="Models" binding="m" onCommit={(binding) => recorded.push(binding)} /></>);
  const icon = container.querySelector<HTMLButtonElement>('[aria-label="Models"]');
  if (!icon) throw new Error("Missing icon");
  await act(async () => icon.focus());
  await act(async () => { await Bun.sleep(10); });
  expect(document.querySelector('[role="tooltip"]')).not.toBeNull();
  await key(icon);
  expect(document.querySelector('[role="tooltip"]')).toBeNull();
  expect(container.querySelector("dialog")).not.toBeNull();
  const recorder = container.querySelector<HTMLButtonElement>('[aria-label="Rebind Models"]');
  await act(async () => recorder?.click());
  if (!recorder) throw new Error("Missing recorder");
  expect(recorder.textContent).toContain("Press keys");
  await key(recorder);
  expect(recorder.textContent).not.toContain("Press keys");
  expect(recorded).toEqual([]);
  expect(container.querySelector("dialog")).not.toBeNull();
});

function GlobalPanel() {
  const ref = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(true);
  useDismissLayer(open, ref, () => setOpen(false), { preserveNavigation: true });
  return <>
    {open && <aside ref={ref} aria-label="Global panel">Status</aside>}
    <a href="#/agents"><span>Agents</span></a>
    <button type="button" data-nav-preview><span>Registry item</span></button>
    <button type="button" data-nav-open>Open item</button>
    <button type="button" data-navigation>Navigate</button>
    <a href="https://example.com">External</a>
  </>;
}

test("persistent global layers distinguish route and list-navigation targets from ordinary outside clicks", async () => {
  const container = await render(<GlobalPanel />);
  for (const selector of ["a[href^='#'] span", "[data-nav-preview] span", "[data-nav-open]", "[data-navigation]"]) {
    const target = container.querySelector(selector);
    if (!target) throw new Error("Missing navigation target");
    await pointer(target, "pointerdown");
    expect(container.querySelector("aside")).not.toBeNull();
  }
  const external = container.querySelector("a[href^='https']");
  if (!external) throw new Error("Missing outside link");
  await pointer(external, "pointerdown");
  expect(container.querySelector("aside")).toBeNull();
});
