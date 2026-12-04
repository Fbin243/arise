import { afterAll, afterEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act, useState, type ReactNode } from "react";
import type { Quest } from "../api";
import { Board } from "../pages/QuestBoard";
import { Pager } from "./Pager";

const window = new Window({ url: "http://pager.test/" });
const previous = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({ window, document: window.document, HTMLElement: window.HTMLElement, Event: window.Event, IS_REACT_ACT_ENVIRONMENT: true })) {
  previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}
const { createRoot } = await import("react-dom/client");
const container = document.createElement("div");
document.body.append(container);
let cleanup = () => undefined;

afterEach(async () => {
  await act(async () => cleanup());
});

afterAll(async () => {
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  await window.happyDOM.close();
});

async function render(node: ReactNode) {
  const root = createRoot(container);
  cleanup = () => { root.unmount(); };
  await act(async () => root.render(node));
}

function PagerHarness() {
  const [page, setPage] = useState(1);
  return <Pager label="Rows" page={page} size={10} total={200} onPage={setPage} onSize={() => undefined} />;
}

const pageLabels = () => [...container.querySelectorAll("nav li")].map((item) => item.textContent?.trim() ?? "").filter((text) => text !== "");

async function goTo(page: string) {
  const input = container.querySelector<HTMLInputElement>('input[aria-label="Go to page"]');
  if (!input) throw new Error("missing go to input");
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(input, page);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => input.form?.requestSubmit());
}

test("pager shows two pages at each end, marks the active page and jumps with go to", async () => {
  await render(<PagerHarness />);
  expect(pageLabels()).toEqual(["1", "2", "…", "19", "20"]);
  expect(container.querySelector('[aria-current="page"]')?.textContent).toBe("1");
  expect(container.querySelector('[aria-current="page"]')?.className).toContain("bg-accent!");
  await goTo("10");
  expect(pageLabels()).toEqual(["1", "2", "…", "10", "…", "19", "20"]);
  expect(container.querySelector('[aria-current="page"]')?.textContent).toBe("10");
  expect(container.querySelector('[role="status"]')?.textContent).toBe("91–100 of 200");
  await goTo("500");
  expect(container.querySelector('[aria-current="page"]')?.textContent).toBe("20");
  expect(container.querySelector<HTMLInputElement>('input[aria-label="Go to page"]')?.value).toBe("");
});

const quest = (index: number, lane: Quest["lane"] = "cleared"): Quest => ({
  id: `q${String(index).padStart(3, "0")}`, repoId: "r", title: `Quest ${String(index)}`, branch: null, slug: "s", stage: "done", activity: "idle",
  status: "cleared", lane, needsHumanReason: null, worktree: null, pause: null,
  progress: [], labels: {}, facts: {}, plan: null, fixLoops: 0, costUsd: 0, createdAt: 0, startedAt: 0, updatedAt: index,
});

const laneCards = (title: string) => [...container.querySelectorAll(`section[aria-label="${title}"] [data-nav-item]`)].map((card) => card.getAttribute("data-nav-item"));

test("board columns show the newest 10 quests and reveal 10 more per click", async () => {
  const quests = [...Array.from({ length: 25 }, (_, i) => quest(i + 1)), quest(100, "ready")];
  await render(<Board quests={quests} open={null} onOpen={() => undefined} />);
  expect(container.querySelector('nav[aria-label$="pagination"]')).toBeNull();
  expect(laneCards("Quest cleared")).toHaveLength(10);
  expect(laneCards("Quest cleared")[0]).toBe("q025");
  expect(laneCards("Ready")).toEqual(["q100"]);
  expect(container.querySelector('[aria-label="Show more in Ready"]')).toBeNull();
  const more = () => container.querySelector<HTMLButtonElement>('[aria-label="Show more in Quest cleared"]');
  expect(more()?.textContent).toBe("Show more (15)");
  expect(more()?.previousElementSibling?.getAttribute("data-nav-item")).toBe("q016");
  await act(async () => more()?.click());
  expect(laneCards("Quest cleared")).toHaveLength(20);
  expect(more()?.textContent).toBe("Show more (5)");
  await act(async () => more()?.click());
  expect(laneCards("Quest cleared")).toHaveLength(25);
  expect(more()).toBeNull();
});

test("board reveals a hidden quest that page find selected", async () => {
  const quests = Array.from({ length: 25 }, (_, i) => quest(i + 1));
  await render(<Board quests={quests} open={null} onOpen={() => undefined} reveal="q003" />);
  expect(laneCards("Quest cleared")).toHaveLength(23);
  expect(laneCards("Quest cleared").at(-1)).toBe("q003");
});
