import { afterAll, afterEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import { recallItem } from "./list-nav";
import type { Route } from "./router";
import { useListMemory } from "./use-list-memory";

const window = new Window({ url: "http://memory.test/#/agents" });
const originals = new Map<string, PropertyDescriptor | undefined>();
const methods = new Map(["getClientRects", "scrollIntoView"].map((key) =>
  [key, Object.getOwnPropertyDescriptor(window.HTMLElement.prototype, key)] as const));
for (const key of ["window", "document", "navigator", "Document", "HTMLElement", "HTMLButtonElement", "HTMLAnchorElement", "MutationObserver", "IS_REACT_ACT_ENVIRONMENT"]) {
  originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  const value = key === "IS_REACT_ACT_ENVIRONMENT" ? true : Reflect.get(window, key);
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}
Object.defineProperty(window.HTMLElement.prototype, "getClientRects", {
  configurable: true,
  value() { return [new window.DOMRect(0, 0, 100, 20)]; },
});
Object.defineProperty(window.HTMLElement.prototype, "scrollIntoView", { configurable: true, value() {} });
const { createRoot } = await import("react-dom/client");
let root: ReturnType<typeof createRoot> | undefined;

afterEach(async () => {
  await act(() => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
});
afterAll(async () => {
  await window.happyDOM.close();
  for (const [key, descriptor] of methods) {
    if (descriptor) Object.defineProperty(window.HTMLElement.prototype, key, descriptor);
    else Reflect.deleteProperty(window.HTMLElement.prototype, key);
  }
  for (const [key, descriptor] of originals) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
});

function Harness({ route, suppressRestoration }: { route: Route; suppressRestoration: boolean }) {
  useListMemory(route, suppressRestoration);
  return <>
    <nav aria-label="Main"><a href="#/agents" aria-current="page">Agents</a></nav>
    <main id="main" tabIndex={-1} data-nav-page={route.tab}>
      <button type="button" data-nav-item="one">One</button>
      <button type="button" data-nav-item="two">Two</button>
      <input aria-label="Quest prompt" />
    </main>
    <div><button type="button" data-nav-item="outside">Outside list</button></div>
  </>;
}

async function render(route: Route, suppressRestoration = false) {
  if (!root) {
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  }
  await act(() => root?.render(<Harness route={route} suppressRestoration={suppressRestoration} />));
}

function element(selector: string) {
  const target = document.querySelector<HTMLElement>(selector);
  if (!target) throw new Error(`Missing ${selector}`);
  return target;
}

test("list memory follows focused rows even while previewing and ignores rows outside the page", async () => {
  await render({ tab: "agents", id: "one" });
  await act(() => element('[data-nav-item="two"]').focus());
  expect(recallItem("agents")).toBe("two");
  await act(() => element('[data-nav-item="outside"]').focus());
  expect(recallItem("agents")).toBe("two");
  await act(() => element('[data-nav-item="one"]').focus());
  await render({ tab: "agents", id: null });
  expect(document.activeElement?.getAttribute("data-nav-item")).toBe("one");
});

test("closing a preview via its sidebar link does not move focus back into the old list", async () => {
  await render({ tab: "agents", id: "two" });
  await act(() => element('[data-nav-item="two"]').focus());
  await act(() => element("nav a").focus());
  await render({ tab: "agents", id: null });
  await Bun.sleep(80);
  expect(document.activeElement).toBe(element("nav a"));
  expect(recallItem("agents")).toBe("two");
});

test("an explicit composer request skips list restoration even after the request clears", async () => {
  const home = { tab: "quests", id: null } as const;
  await render({ tab: "quests", id: "one" });
  await act(() => element('[data-nav-item="one"]').focus());
  const prompt = element('[aria-label="Quest prompt"]');
  await act(() => prompt.focus());
  await render(home, true);
  expect(document.activeElement).toBe(prompt);
  await render(home);
  expect(document.activeElement).toBe(prompt);
});
