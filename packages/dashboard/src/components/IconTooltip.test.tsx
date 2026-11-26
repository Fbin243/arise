import { afterAll, afterEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act, type ReactNode } from "react";
import { IconTooltip } from "./IconTooltip";
import { IconButton } from "./IconButton";
import { ActionLabel } from "./Icon";
import { ActionButton } from "./ActionButton";
import { DEFAULT_SETTINGS } from "../settings";
import { resetSettings, updateSettings } from "../settings-store";
import { iconTarget, tooltipBindings, tooltipLabel, tooltipPosition } from "../tooltip";
import { readFileSync } from "node:fs";

const window = new Window({ url: "http://tooltip.test" });
const original = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  window, document: window.document, Node: window.Node, Element: window.Element, HTMLElement: window.HTMLElement,
  MutationObserver: window.MutationObserver, Event: window.Event, IS_REACT_ACT_ENVIRONMENT: true,
})) {
  original.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}
const { createRoot } = await import("react-dom/client");
let cleanup = () => undefined;
afterEach(async () => {
  await act(async () => { cleanup(); resetSettings(); });
});
afterAll(async () => {
  for (const [key, descriptor] of original) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  await window.happyDOM.close();
});

async function render(node: ReactNode) {
  document.documentElement.setAttribute("data-motion", "reduce");
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  cleanup = () => { root.unmount(); container.remove(); };
  await act(async () => root.render(<>{node}<IconTooltip /></>));
  return container;
}

async function event(node: Element | Document, type: string, delay = 10, relatedTarget?: Element) {
  const dispatched = new Event(type, { bubbles: true });
  if (relatedTarget) Object.defineProperty(dispatched, "relatedTarget", { value: relatedTarget });
  await act(async () => { node.dispatchEvent(dispatched); });
  await act(async () => { await Bun.sleep(delay); });
}

test("icon buttons show a hoverable tooltip with shortcuts and restore native titles and descriptions", async () => {
  const container = await render(<IconButton icon="users" label="Models" shortcutAction="models" aria-describedby="existing" />);
  const button = container.querySelector("button");
  expect(button).not.toBeNull();
  if (!button) return;
  await event(button.querySelector("svg") ?? button, "pointerover", 330);
  const tooltip = document.querySelector('[role="tooltip"]');
  expect(tooltip?.textContent).toContain("Models");
  expect(tooltip?.querySelector("kbd")?.textContent).toBe("M");
  expect(button.getAttribute("aria-describedby")).toContain(tooltip?.id ?? "missing");
  expect(button.hasAttribute("title")).toBe(false);
  if (tooltip) await event(tooltip, "pointerover");
  expect(document.querySelector('[role="tooltip"]')).not.toBeNull();
  await event(document, "click");
  expect(document.querySelector('[role="tooltip"]')).toBeNull();
  expect(button.getAttribute("title")).toBe("Models");
  expect(button.getAttribute("aria-describedby")).toBe("existing");
});

test("keyboard focus works for legacy icon labels, respects custom and disabled shortcuts, and Escape dismisses first", async () => {
  const container = await render(<button type="button"><ActionLabel icon="copy" label="Copy" shortcutAction="models" /></button>);
  const button = container.querySelector("button");
  if (!button) throw new Error("Missing button");
  await event(button, "focusin");
  expect(document.querySelector('[role="tooltip"]')?.textContent).toContain("Copy");
  await act(async () => updateSettings({ shortcuts: { models: "g z" } }));
  expect(Array.from(document.querySelectorAll('[role="tooltip"] kbd')).map((key) => key.textContent)).toEqual(["G", "Z"]);
  expect(document.querySelector('[role="tooltip"]')?.textContent).toContain("Copy");
  await act(async () => updateSettings({ shortcutsEnabled: false }));
  expect(document.querySelector('[role="tooltip"] kbd')).toBeNull();
  const escape = new Event("keydown", { bubbles: true, cancelable: true });
  Object.defineProperty(escape, "key", { value: "Escape" });
  await act(async () => document.dispatchEvent(escape));
  expect(escape.defaultPrevented).toBe(true);
  expect(document.querySelector('[role="tooltip"]')).toBeNull();
  expect(button.querySelector("span")?.getAttribute("title")).toBe("Copy");
});

test("local save shortcuts remain available when global shortcuts are off and modal tooltips stay in their dialog", async () => {
  const container = await render(<dialog open><ActionButton icon="save" label="Save config" aria-keyshortcuts="Control+S Meta+S" /></dialog>);
  await act(async () => updateSettings({ shortcutsEnabled: false }));
  const button = container.querySelector("button");
  if (!button) throw new Error("Missing button");
  await event(button, "focusin");
  const tooltip = document.querySelector('[role="tooltip"]');
  expect(container.querySelector("dialog")?.contains(tooltip)).toBe(true);
  expect(tooltip?.querySelectorAll("kbd")).toHaveLength(4);
  await event(document, "scroll");
  expect(document.querySelector('[role="tooltip"]')).toBeNull();
  expect(button.hasAttribute("aria-describedby")).toBe(false);
});

test("disabled controls have descriptions, touching does not open tooltips, and leaving or removing targets dismisses", async () => {
  const container = await render(<IconButton icon="delete" label="Delete" disabled />);
  const button = container.querySelector("button");
  if (!button) throw new Error("Missing button");
  const touch = new Event("pointerover", { bubbles: true });
  Object.defineProperty(touch, "pointerType", { value: "touch" });
  await act(async () => { button.dispatchEvent(touch); await Bun.sleep(330); });
  expect(document.querySelector('[role="tooltip"]')).toBeNull();
  await event(button, "pointerover", 330);
  expect(document.querySelector('[role="tooltip"]')?.textContent).toBe("Delete");
  await event(button, "pointerout", 140);
  expect(document.querySelector('[role="tooltip"]')).toBeNull();
  await event(button, "pointerover", 330);
  await act(async () => { button.remove(); await Bun.sleep(10); });
  expect(document.querySelector('[role="tooltip"]')).toBeNull();
  container.append(button);
});

test("tooltip detection ignores text actions and positions long descriptions inside every viewport edge", () => {
  const button = document.createElement("button");
  button.innerHTML = '<svg></svg><span data-icon-action title="Refresh">Refresh</span>';
  expect(iconTarget(button.querySelector("svg"))).toBe(button);
  expect(iconTarget(document)).toBeNull();
  expect(tooltipLabel(button)).toBe("Refresh");
  button.innerHTML = "<svg></svg>Confirm";
  expect(iconTarget(button)).toBeNull();
  button.setAttribute("aria-label", "Refresh");
  expect(iconTarget(button)).toBeNull();
  button.innerHTML = '<svg></svg><span class="sr-only">Refresh</span>';
  expect(iconTarget(button)).toBe(button);
  button.setAttribute("data-shortcut-action", "models palette palette.cmd");
  expect(tooltipBindings(button, DEFAULT_SETTINGS)).toEqual(["m", "ctrl+k", "meta+k"]);
  expect(tooltipBindings(button, { ...DEFAULT_SETTINGS, shortcuts: { models: null, palette: "x" } })).toEqual(["x", "meta+k"]);
  expect(tooltipPosition(new window.DOMRect(300, 90, 40, 40), { width: 150, height: 50 }, { width: 350, height: 150 })).toEqual({ left: 192, top: 32 });
  expect(tooltipPosition(new window.DOMRect(-20, 0, 40, 10), { width: 150, height: 50 }, { width: 350, height: 150 })).toEqual({ left: 8, top: 18 });
});

test("hover and focus move between adjacent icon buttons without losing the next tooltip", async () => {
  const container = await render(<>
    <IconButton icon="users" label="Models" shortcutAction="models" />
    <IconButton icon="search" label="Search" shortcutAction="palette" />
    <IconButton icon="refresh" label="Refresh" />
  </>);
  const buttons = [...container.querySelectorAll("button")];
  for (const [index, button] of buttons.entries()) {
    await event(button, "pointerover", 330);
    expect(document.querySelector('[role="tooltip"]')?.textContent).toContain(button.getAttribute("aria-label") ?? "missing");
    expect(document.querySelectorAll('[role="tooltip"]')).toHaveLength(1);
    if (index > 0) expect(buttons[index - 1]?.hasAttribute("aria-describedby")).toBe(false);
  }
  for (const button of buttons.toReversed()) {
    await event(button, "focusin");
    expect(document.querySelector('[role="tooltip"]')?.textContent).toContain(button.getAttribute("aria-label") ?? "missing");
  }
});

test("moving within a pending button keeps its timer and moving away cancels stale descriptions", async () => {
  const container = await render(<>
    <IconButton icon="refresh" label="Refresh" />
    <IconButton icon="save" label="Save" />
  </>);
  const [refresh, save] = [...container.querySelectorAll("button")];
  const svg = refresh?.querySelector("svg");
  if (!refresh || !save || !svg) throw new Error("Missing icon controls");
  await event(refresh, "pointerover", 160);
  await event(refresh, "pointerout", 10, svg);
  await event(svg, "pointerover", 160, refresh);
  expect(document.querySelector('[role="tooltip"]')?.textContent).toBe("Refresh");
  await event(document, "click");
  await event(refresh, "pointerover", 50);
  await event(refresh, "pointerout", 10, save);
  await event(save, "pointerover", 330, refresh);
  expect(document.querySelector('[role="tooltip"]')?.textContent).toBe("Save");
  await event(save, "pointerout", 140, document.body);
  expect(document.querySelector('[role="tooltip"]')).toBeNull();
});

test("same accessible labels keep distinct descriptions and text dropdowns do not receive icon tooltips", async () => {
  const container = await render(<>
    <IconButton icon="refresh" label="Action" data-tooltip="Refresh providers" />
    <IconButton icon="refresh" label="Action" data-tooltip="Reload status" />
    <button type="button" aria-label="Connection"><svg aria-hidden="true" />All providers</button>
  </>);
  const [first, second, dropdown] = [...container.querySelectorAll("button")];
  if (!first || !second || !dropdown) throw new Error("Missing controls");
  await event(first, "focusin");
  expect(document.querySelector('[role="tooltip"]')?.textContent).toBe("Refresh providers");
  await event(second, "focusin");
  expect(document.querySelector('[role="tooltip"]')?.textContent).toBe("Reload status");
  expect(first.getAttribute("title")).toBe("Action");
  await event(document, "click");
  await event(dropdown, "pointerover", 330);
  expect(document.querySelector('[role="tooltip"]')).toBeNull();
  expect(iconTarget(dropdown)).toBeNull();
});

test("tooltips use compact fixed-size typography instead of scaling with UI rem settings", async () => {
  const container = await render(<IconButton icon="users" label="Models" shortcutAction="models" />);
  const button = container.querySelector("button");
  if (!button) throw new Error("Missing button");
  await event(button, "focusin");
  const tooltip = document.querySelector('[role="tooltip"]');
  expect(tooltip?.className).toContain("icon-tooltip");
  expect(tooltip?.querySelector("[data-tooltip-shortcuts] kbd")?.textContent).toBe("M");
  const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  const style = css.match(/\.icon-tooltip \{([^}]+)\}/)?.[1] ?? "";
  expect(style).toContain("font: 400 11px / 16px");
  expect(style).toContain("padding: 4px 6px");
  expect(style).toContain("max-width: min(280px, calc(100vw - 16px))");
  expect(style).not.toContain("rem");
  expect(css).toContain("font-size: 10px");
});
