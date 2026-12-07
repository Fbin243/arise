import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { enterPage, focusMain, focusSidebar, moveVertical, pageStep, rememberItem, restoreItem, scopeOf } from "./list-nav";
import { revealActiveNavLink } from "./Shell";

const window = new Window({ url: "http://navigation.test/#/agents" });
const originals = new Map<string, PropertyDescriptor | undefined>();
const methods = new Map(["getClientRects", "scrollIntoView"].map((key) =>
  [key, Object.getOwnPropertyDescriptor(window.HTMLElement.prototype, key)] as const));
for (const key of ["window", "document", "Document", "Element", "HTMLElement", "HTMLAnchorElement", "HTMLButtonElement", "HTMLInputElement", "MutationObserver", "Event"]) {
  originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  const value = key === "window" ? window : Reflect.get(window, key);
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}
Object.defineProperty(window.HTMLElement.prototype, "getClientRects", {
  configurable: true,
  value() { return [new window.DOMRect(0, 0, 100, 20)]; },
});
Object.defineProperty(window.HTMLElement.prototype, "scrollIntoView", { configurable: true, value() {} });

beforeEach(() => {
  window.localStorage.clear();
  window.location.hash = "#/agents";
  document.body.innerHTML = `<nav aria-label="Main">
    <a href="#/agents" aria-current="page">Agents</a><a href="#/skills">Skills</a>
  </nav><main id="main" tabindex="-1" data-nav-page="agents"></main>`;
});
afterEach(() => {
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

function main() {
  const root = document.getElementById("main");
  if (!root) throw new Error("Missing content");
  return root;
}

function sidebar() {
  const link = document.querySelector<HTMLAnchorElement>("nav a");
  if (!link) throw new Error("Missing sidebar");
  link.focus();
  return link;
}

test.each([
  { edge: "right clipped", direction: "row", start: 100.25, expected: 151 },
  { edge: "left clipped", direction: "row", start: 10.75, expected: 80 },
  { edge: "visible", direction: "row", start: 40, expected: 100 },
  { edge: "desktop sidebar", direction: "column", start: 100, expected: 100 },
])("revealing the active navigation link: $edge", ({ direction, start, expected }) => {
  const nav = document.createElement("nav");
  nav.style.flexDirection = direction;
  nav.scrollLeft = 100;
  nav.scrollTop = 20;
  nav.getBoundingClientRect = () => new window.DOMRect(30, 0, 100, 40);
  const link = document.createElement("a");
  link.href = "#/logs";
  link.setAttribute("aria-current", "page");
  link.getBoundingClientRect = () => new window.DOMRect(start + 100 - nav.scrollLeft, 0, 80, 40);
  const content = main();
  nav.append(link);
  document.body.append(nav);
  content.focus();

  revealActiveNavLink(nav);

  expect(nav.scrollLeft).toBe(expected);
  expect(nav.scrollTop).toBe(20);
  expect(document.activeElement).toBe(content);
  if (direction === "row") {
    const bounds = link.getBoundingClientRect();
    expect(bounds.left).toBeGreaterThanOrEqual(30);
    expect(bounds.right).toBeLessThanOrEqual(130);
  }
});

test("page shortcuts activate library controls and skip aria-disabled boundaries", () => {
  main().innerHTML = `<a role="button" tabindex="-1" aria-label="Previous page" aria-disabled="true">Previous</a>
    <a role="button" tabindex="0" aria-label="Next page" aria-disabled="false">Next</a>`;
  const clicked: string[] = [];
  main().addEventListener("click", (event) => {
    if (event.target instanceof HTMLElement) clicked.push(event.target.textContent ?? "");
  });
  pageStep("Previous page");
  expect(clicked).toEqual([]);
  pageStep("Next page");
  expect(clicked).toEqual(["Next"]);
});

test("entering a ready list focuses and previews its selected item on the first press", () => {
  main().innerHTML = `<button data-nav-item="first" data-nav-preview>First</button>
    <button data-nav-item="selected" data-nav-preview aria-current="true">Selected</button>`;
  let opened = "";
  main().addEventListener("click", (event) => {
    if (event.target instanceof HTMLElement) opened = event.target.textContent ?? "";
  });
  sidebar();
  enterPage();
  expect(document.activeElement?.getAttribute("data-nav-item")).toBe("selected");
  expect(opened).toBe("Selected");
  moveVertical(-1);
  expect(document.activeElement?.getAttribute("data-nav-item")).toBe("first");
  expect(opened).toBe("First");
});

test("one entry request waits for a cold list instead of leaving focus on the content container", async () => {
  main().innerHTML = '<div aria-busy="true">Loading</div>';
  sidebar();
  enterPage();
  await Bun.sleep(100);
  main().innerHTML = '<li data-nav-item="loaded">Loaded</li>';
  await Bun.sleep(10);
  expect(document.activeElement?.getAttribute("data-nav-item")).toBe("loaded");
  expect(document.activeElement?.getAttribute("tabindex")).toBe("-1");
});

test("entry waits for the intended page and never focuses an item in the previous list", async () => {
  main().setAttribute("data-nav-page", "skills");
  main().innerHTML = '<button data-nav-item="old">Old</button>';
  sidebar();
  enterPage();
  expect(document.activeElement?.closest("nav")).not.toBeNull();
  main().innerHTML = '<button data-nav-item="new">New</button>';
  main().setAttribute("data-nav-page", "agents");
  await Bun.sleep(10);
  expect(document.activeElement?.getAttribute("data-nav-item")).toBe("new");
});

test("remembered rows restore consistently and pending entry cannot steal focus back from the sidebar", async () => {
  rememberItem("agents", "remembered");
  main().innerHTML = '<button data-nav-item="first">First</button><button data-nav-item="remembered">Remembered</button>';
  sidebar();
  enterPage();
  expect(document.activeElement?.getAttribute("data-nav-item")).toBe("remembered");
  main().innerHTML = '<div aria-busy="true">Loading</div>';
  restoreItem("agents");
  focusSidebar();
  main().innerHTML = '<button data-nav-item="remembered">Remembered</button>';
  await Bun.sleep(100);
  expect(document.activeElement?.closest("nav")).not.toBeNull();
});

test("preview-off enters without opening and empty pages still focus their main region", async () => {
  window.localStorage.setItem("arise.preview", "off");
  main().innerHTML = '<button data-nav-item="plain" data-nav-preview>Plain</button>';
  let opened = 0;
  main().addEventListener("click", () => { opened += 1; });
  sidebar();
  enterPage();
  await Bun.sleep(10);
  expect(document.activeElement?.getAttribute("data-nav-item")).toBe("plain");
  expect(opened).toBe(0);
  main().replaceChildren();
  sidebar();
  enterPage();
  await Bun.sleep(10);
  expect(document.activeElement?.id).toBe("main");
});

test("old main focus timers and cold-list transfers do not override newer keyboard or focus intent", async () => {
  main().innerHTML = '<button data-nav-item="ready">Ready</button>';
  focusMain();
  sidebar();
  enterPage();
  await Bun.sleep(80);
  expect(document.activeElement?.getAttribute("data-nav-item")).toBe("ready");
  main().innerHTML = '<div aria-busy="true">Loading</div>';
  sidebar();
  enterPage();
  document.dispatchEvent(new Event("keydown", { bubbles: true }));
  main().innerHTML = '<button data-nav-item="late">Late</button>';
  await Bun.sleep(10);
  expect(document.activeElement?.closest("nav")).not.toBeNull();
  main().innerHTML = '<div aria-busy="true">Loading</div>';
  enterPage();
  const search = document.createElement("input");
  document.body.append(search);
  search.focus();
  main().innerHTML = '<button data-nav-item="later">Later</button>';
  await Bun.sleep(10);
  expect(document.activeElement).toBe(search);
});

test("focused global-panel lists navigate their own rows without moving focus to the current page", () => {
  main().innerHTML = '<button data-nav-item="page-row">Page row</button>';
  const popup = document.createElement("aside");
  popup.setAttribute("data-nav-scope", "");
  popup.innerHTML = '<button>Refresh</button><article data-nav-item="home">Home</article><article data-nav-item="work">Work</article>';
  document.body.append(popup);
  popup.querySelector("button")?.focus();
  moveVertical(1);
  expect(document.activeElement?.getAttribute("data-nav-item")).toBe("home");
  moveVertical(1);
  expect(document.activeElement?.getAttribute("data-nav-item")).toBe("work");
  moveVertical(-1);
  expect(document.activeElement?.getAttribute("data-nav-item")).toBe("home");
  main().querySelector("button")?.focus();
  expect(document.activeElement?.getAttribute("data-nav-item")).toBe("page-row");
  expect(scopeOf()).toBe(document);
  expect(document.querySelectorAll("#main [data-nav-item]")).toHaveLength(1);
  moveVertical(1);
  expect(document.activeElement?.getAttribute("data-nav-item")).toBe("page-row");
});

test("keyboard transfers keep one explicit focus frame across sidebar, cards and empty main", () => {
  main().innerHTML = '<button data-nav-item="card-a">A</button><button data-nav-item="card-b">B</button>';
  focusSidebar();
  expect(document.activeElement?.hasAttribute("data-keyboard-focus")).toBe(true);
  enterPage();
  expect(document.activeElement?.getAttribute("data-nav-item")).toBe("card-a");
  expect(document.querySelectorAll("[data-keyboard-focus]")).toHaveLength(1);
  moveVertical(1);
  expect(document.activeElement?.getAttribute("data-nav-item")).toBe("card-b");
  expect(document.activeElement?.hasAttribute("data-keyboard-focus")).toBe(true);
  focusSidebar();
  expect(document.querySelectorAll("#main [data-keyboard-focus]")).toHaveLength(0);
  main().replaceChildren();
  enterPage();
  expect(document.activeElement?.id).toBe("main");
  expect(document.activeElement?.hasAttribute("data-keyboard-focus")).toBe(true);
});

test("a loading kanban keeps sidebar focus until its first card is ready", async () => {
  main().innerHTML = '<div aria-label="Quest board" aria-busy="true"></div>';
  sidebar();
  enterPage();
  expect(document.activeElement?.closest("nav")).not.toBeNull();
  main().innerHTML = '<div aria-label="Quest board"><button data-nav-item="quest-ready">Ready</button></div>';
  await Bun.sleep(10);
  expect(document.activeElement?.getAttribute("data-nav-item")).toBe("quest-ready");
  expect(document.activeElement?.hasAttribute("data-keyboard-focus")).toBe(true);
});

test("sidebar stepping moves the frame and returns it without leaving stale highlights", () => {
  focusSidebar();
  moveVertical(1);
  expect(document.activeElement?.getAttribute("href")).toBe("#/skills");
  expect(document.activeElement?.hasAttribute("data-keyboard-focus")).toBe(true);
  moveVertical(1);
  expect(document.activeElement?.getAttribute("href")).toBe("#/skills");
  moveVertical(-1);
  expect(document.activeElement?.getAttribute("href")).toBe("#/agents");
  expect(document.querySelectorAll("[data-keyboard-focus]")).toHaveLength(1);
});
