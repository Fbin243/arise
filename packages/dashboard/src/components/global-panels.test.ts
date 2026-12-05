import { afterAll, afterEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act, createElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createApiClient } from "@arise/client";
import { setHttpClient } from "../api";
import { Shell } from "../Shell";
import { resetSettings } from "../settings-store";
import { parseHash } from "../router";
import { requestPageFind } from "../page-find-state";

const window = new Window({ url: "http://global-panels.test/#/agents" });
const original = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  window, document: window.document, Document: window.Document, Node: window.Node, Element: window.Element,
  HTMLElement: window.HTMLElement, HTMLInputElement: window.HTMLInputElement, HTMLButtonElement: window.HTMLButtonElement,
  HTMLAnchorElement: window.HTMLAnchorElement, HTMLTextAreaElement: window.HTMLTextAreaElement, HTMLSelectElement: window.HTMLSelectElement,
  MutationObserver: window.MutationObserver, Event: window.Event, KeyboardEvent: window.KeyboardEvent, IS_REACT_ACT_ENVIRONMENT: true,
  getComputedStyle: window.getComputedStyle.bind(window),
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

function required<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`Missing ${selector}`);
  return element;
}

async function render(
  globalStop: (path: string) => Response | Promise<Response> = () => Response.json({ stop: false }),
  doctor: () => Response | Promise<Response> = () => Response.json({ at: 1, status: "ok", checks: [] }),
) {
  document.documentElement.setAttribute("data-motion", "reduce");
  window.location.hash = "#/agents";
  setHttpClient(createApiClient("http://global-panels.test", async (input) => {
    const path = new URL(String(input)).pathname;
    if (path === "/api/status" || path === "/api/stop" || path === "/api/resume") return globalStop(path);
    if (path === "/api/health/doctor") return doctor();
    if (path === "/api/provider-profiles") return Response.json([
      { id: "home", provider: "openai", label: "Home", method: "oauth", active: true, needsAuth: false,
        usage: { status: "unavailable", windows: [], checkedAt: 1 } },
    ]);
    return Response.json([]);
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  cleanup = () => { root.unmount(); client.clear(); container.remove(); };
  const draw = async () => {
    const children = createElement("p", null, `Current page ${window.location.hash}`);
    const shell = createElement(Shell, { route: parseHash(window.location.hash), children });
    await act(async () => root.render(createElement(QueryClientProvider, { client }, shell)));
  };
  await draw();
  await act(async () => { await Bun.sleep(20); });
  return draw;
}

async function pointer(target: Element) {
  const event = new Event("pointerdown", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "button", { value: 0 });
  await act(async () => { target.dispatchEvent(event); });
}

async function key(keyValue: string, modifiers: { ctrlKey?: boolean; shiftKey?: boolean } = {}) {
  const event = new KeyboardEvent("keydown", { key: keyValue, ...modifiers, bubbles: true, cancelable: true });
  await act(async () => {
    (document.activeElement ?? document).dispatchEvent(event);
  });
  return event.defaultPrevented;
}

async function click(selector: string) {
  const button = required<HTMLButtonElement>(selector);
  await pointer(button);
  await act(async () => button.click());
}

test("Usage remains open across sidebar navigation and route changes, displays OpenAI, and still explicitly dismisses", async () => {
  const draw = await render();
  await click('[aria-label="Show usage"]');
  await act(async () => { await Bun.sleep(20); });
  expect(required('[aria-label="Provider usage status"]').textContent).toContain("OpenAI");
  const link = required<HTMLAnchorElement>('nav a[href="#/skills"]');
  await pointer(link);
  await act(async () => link.click());
  await draw();
  expect(required("#main").textContent).toContain("#/skills");
  expect(document.querySelector('[aria-label="Provider usage status"]')).not.toBeNull();
  await act(async () => { window.location.hash = "#/logs"; });
  await draw();
  expect(document.querySelector('[aria-label="Provider usage status"]')).not.toBeNull();
  const mainFocused = new Promise<void>((resolve) => {
    required("#main").addEventListener("focus", () => resolve(), { once: true });
  });
  await key("g");
  await key("s");
  await draw();
  await act(async () => { await mainFocused; });
  expect(document.activeElement?.id).toBe("main");
  expect(required("#main").textContent).toContain("#/skills");
  expect(document.querySelector('[aria-label="Provider usage status"]')).not.toBeNull();
  await key("Escape");
  expect(document.querySelector('[aria-label="Provider usage status"]')).toBeNull();
  await click('[aria-label="Show usage"]');
  await pointer(required("#main"));
  expect(document.querySelector('[aria-label="Provider usage status"]')).toBeNull();
  await click('[aria-label="Show usage"]');
  await key("c", { ctrlKey: true });
  expect(document.querySelector('[aria-label="Provider usage status"]')).toBeNull();
  await click('[aria-label="Show usage"]');
  await click('aside[aria-label="Provider usage status"] [aria-label="Hide usage"]');
  expect(document.querySelector('[aria-label="Provider usage status"]')).toBeNull();
});

test("Doctor receives focus on open, stays open through navigation and supports dismissal", async () => {
  const draw = await render();
  const trigger = 'button[aria-label="Health checks"]';
  const dialog = '[role="dialog"][aria-label="Health checks"]';
  await click(trigger);
  expect(document.activeElement?.matches(dialog)).toBe(true);
  const link = required<HTMLAnchorElement>('nav a[href="#/skills"]');
  await act(async () => link.focus());
  await pointer(link);
  await act(async () => link.click());
  await draw();
  expect(required("#main").textContent).toContain("#/skills");
  expect(document.querySelector(dialog)).not.toBeNull();
  expect(document.activeElement === link).toBe(true);
  expect(await key("Tab")).toBe(true);
  expect(required(dialog).contains(document.activeElement)).toBe(true);
  await act(async () => { window.location.hash = "#/settings"; });
  await draw();
  expect(document.querySelector(dialog)).not.toBeNull();
  await click('[aria-label="Close Doctor"]');
  expect(document.querySelector(dialog)).toBeNull();
  expect(document.activeElement?.matches(trigger)).toBe(true);
  await click(trigger);
  await pointer(required("#main"));
  expect(document.querySelector(dialog)).toBeNull();
  for (const [value, ctrl] of [["Escape", false], ["c", true]] as const) {
    await click(trigger);
    expect(document.activeElement?.matches(dialog)).toBe(true);
    await key(value, { ctrlKey: ctrl });
    expect(document.querySelector(dialog)).toBeNull();
    expect(document.activeElement?.matches(trigger)).toBe(true);
  }
});

test("Doctor skips a pending Re-check and releases Tab when dismissed", async () => {
  const report = Promise.withResolvers<Response>();
  await render(undefined, () => report.promise);
  const trigger = 'button[aria-label="Health checks"]';
  await click(trigger);
  const panel = required('[role="dialog"][aria-label="Health checks"]');
  const close = required('[aria-label="Close Doctor"]');
  expect(panel.querySelector("button:disabled")?.textContent).toBe("Re-check");
  expect(await key("Tab")).toBe(true);
  expect(document.activeElement === close).toBe(true);
  expect(await key("Tab", { shiftKey: true })).toBe(true);
  expect(document.activeElement === close).toBe(true);

  await key("Escape");
  expect(panel.isConnected).toBe(false);
  expect(document.activeElement?.matches(trigger)).toBe(true);
  expect(await key("Tab")).toBe(false);
  await act(async () => {
    report.resolve(Response.json({ at: 1, status: "ok", checks: [] }));
    await Bun.sleep(20);
  });
});

test("Doctor leaves Tab alone while another dismissal layer is on top", async () => {
  await render();
  await click('button[aria-label="Health checks"]');
  await act(async () => requestPageFind());
  const panel = required('[role="dialog"][aria-label="Health checks"]');
  expect(document.activeElement?.matches('input[aria-label="Find in page"]')).toBe(true);
  expect(await key("Tab")).toBe(false);
  await key("Escape");
  expect(panel.isConnected).toBe(true);
  expect(await key("Tab", { shiftKey: true })).toBe(true);
  expect(document.activeElement?.matches('[aria-label="Close Doctor"]')).toBe(true);
});

test("reopening Usage during its exit cannot be undone by the old transition timer", async () => {
  await render();
  document.documentElement.setAttribute("data-motion", "full");
  await click('[aria-label="Show usage"]');
  await click('header [aria-label="Hide usage"]');
  await click('[aria-label="Show usage"]');
  await act(async () => { await Bun.sleep(240); });
  expect(required('[aria-label="Provider usage status"]').getAttribute("data-state")).toBe("open");
  expect(required('header [aria-label="Hide usage"]').getAttribute("aria-expanded")).toBe("true");
});

test("global STOP waits for confirmation and keeps the header disabled until status refreshes", async () => {
  let stopped = false;
  const actions: string[] = [];
  const refresh = Promise.withResolvers<Response>();
  await render((path) => {
    if (path === "/api/status") {
      if (stopped) return refresh.promise;
      return Response.json({ stop: false });
    }
    actions.push(path);
    stopped = path === "/api/stop";
    return Response.json({ ok: true });
  });
  const stopAll = 'header button[aria-label="Stop all"]';
  const resume = 'header button[aria-label="Resume"]';
  await click(stopAll);
  expect(actions).toEqual([]);
  expect(required<HTMLDialogElement>("dialog").open).toBe(true);
  await click('dialog button[type="button"]');
  expect(document.querySelector("dialog")).toBeNull();
  expect(actions).toEqual([]);

  await click(stopAll);
  await act(async () => {
    required<HTMLFormElement>("dialog form").requestSubmit();
    await Bun.sleep(20);
  });
  expect(actions).toEqual(["/api/stop"]);
  expect(required<HTMLButtonElement>(stopAll).disabled).toBe(true);
  await act(async () => {
    refresh.resolve(Response.json({ stop: true }));
    await Bun.sleep(20);
  });
  expect(required<HTMLButtonElement>(resume).disabled).toBe(false);
  await click(resume);
  await act(async () => { await Bun.sleep(20); });
  expect(actions).toEqual(["/api/stop", "/api/resume"]);
  expect(required<HTMLButtonElement>(stopAll).disabled).toBe(false);
});
