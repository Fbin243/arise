import { afterAll, afterEach, expect, mock, test } from "bun:test";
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

function PagerHarness({ total = 200 }: { total?: number }) {
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(10);
  return <Pager label="Rows" page={page} size={size} total={total} onPage={setPage} onSize={(next) => { setSize(next); setPage(1); }} />;
}

const pageLabels = () => [...container.querySelectorAll('[role="navigation"] li')].map((item) => item.textContent?.trim() ?? "").filter((text) => text !== "");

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

const pageControl = (label: string) => {
  const element = container.querySelector<HTMLElement>(`[role="button"][aria-label="${label}"]`);
  if (!element) throw new Error(`missing ${label}`);
  return element;
};

test("library controls preserve previous, next, ellipsis jumps and disabled boundaries", async () => {
  await render(<PagerHarness />);
  expect(pageControl("Previous page").getAttribute("aria-disabled")).toBe("true");
  expect(pageControl("Previous page").tabIndex).toBe(-1);
  await act(async () => pageControl("Previous page").click());
  expect(container.querySelector('[aria-current="page"]')?.textContent).toBe("1");
  await act(async () => pageControl("Page 2").click());
  expect(container.querySelector('[aria-current="page"]')?.textContent).toBe("2");
  await act(async () => pageControl("Next page").click());
  expect(container.querySelector('[aria-current="page"]')?.textContent).toBe("3");
  await act(async () => pageControl("Previous page").click());
  expect(container.querySelector('[aria-current="page"]')?.textContent).toBe("2");
  await act(async () => pageControl("Jump forward").click());
  expect(container.querySelector('[aria-current="page"]')?.textContent).toBe("3");
  await goTo("20");
  expect(pageControl("Next page").getAttribute("aria-disabled")).toBe("true");
  expect(pageControl("Next page").tabIndex).toBe(-1);
  await act(async () => pageControl("Next page").click());
  expect(container.querySelector('[aria-current="page"]')?.textContent).toBe("20");
});

test("controlled page is clamped and does not trigger a change callback on mount", async () => {
  const onPage = mock();
  await render(<Pager label="Rows" page={999} size={10} total={200} onPage={onPage} onSize={() => undefined} />);
  expect(container.querySelector('[aria-current="page"]')?.textContent).toBe("20");
  expect(onPage).not.toHaveBeenCalled();
  await act(async () => pageControl("Previous page").click());
  expect(onPage).toHaveBeenCalledWith(19);
});

test("small lists show all pages without go to and single-page lists retain the size selector", async () => {
  await render(<PagerHarness total={48} />);
  expect(pageLabels()).toEqual(["1", "2", "3", "4", "5"]);
  expect(container.querySelector('[aria-label="Go to page"]')).toBeNull();
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Rows per page"]')?.click());
  const hundred = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((option) => option.textContent?.includes("100 / page"));
  if (!hundred) throw new Error("missing page size");
  await act(async () => hundred.click());
  expect(pageLabels()).toEqual(["1"]);
  expect(pageControl("Previous page").getAttribute("aria-disabled")).toBe("true");
  expect(pageControl("Next page").getAttribute("aria-disabled")).toBe("true");
  expect(container.querySelector('[role="status"]')?.textContent).toBe("1–48 of 48");
});

test("ten thousand loaded rows keep mounted pagination controls compact", async () => {
  await render(<PagerHarness total={10000} />);
  await goTo("500");
  expect(pageLabels()).toEqual(["1", "2", "…", "500", "…", "999", "1000"]);
  expect(container.querySelectorAll('[role="navigation"] li')).toHaveLength(9);
  expect(container.querySelector('[role="status"]')?.textContent).toBe("4991–5000 of 10000");
});

const quest = (index: number, lane: Quest["lane"] = "done"): Quest => ({
  id: `q${String(index).padStart(3, "0")}`, repoId: "r", title: `Quest ${String(index)}`, branch: null, slug: "s", stage: "done", activity: "idle",
  status: "done", lane, needsHumanReason: null, worktree: null, pause: null,
  progress: [], labels: {}, facts: {}, plan: null, fixLoops: 0, costUsd: 0, createdAt: 0, startedAt: 0, updatedAt: index,
});

const laneCards = (title: string) => [...container.querySelectorAll(`section[aria-label="${title}"] [data-nav-item]`)].map((card) => card.getAttribute("data-nav-item"));

test("board columns show the newest 10 quests and reveal 10 more per click", async () => {
  const quests = [...Array.from({ length: 25 }, (_, i) => quest(i + 1)), quest(100, "working")];
  await render(<Board quests={quests} open={null} onOpen={() => undefined} />);
  expect(container.querySelector('nav[aria-label$="pagination"]')).toBeNull();
  expect(laneCards("Quest done")).toHaveLength(10);
  expect(laneCards("Quest done")[0]).toBe("q025");
  expect(laneCards("Hunting")).toEqual(["q100"]);
  expect(container.querySelector('[aria-label="Show more in Hunting"]')).toBeNull();
  const more = () => container.querySelector<HTMLButtonElement>('[aria-label="Show more in Quest done"]');
  expect(more()?.textContent).toBe("Show more (15)");
  expect(more()?.previousElementSibling?.getAttribute("data-nav-item")).toBe("q016");
  await act(async () => more()?.click());
  expect(laneCards("Quest done")).toHaveLength(20);
  expect(more()?.textContent).toBe("Show more (5)");
  await act(async () => more()?.click());
  expect(laneCards("Quest done")).toHaveLength(25);
  expect(more()).toBeNull();
});

test("board reveals a hidden quest that page find selected", async () => {
  const quests = Array.from({ length: 25 }, (_, i) => quest(i + 1));
  await render(<Board quests={quests} open={null} onOpen={() => undefined} reveal="q003" />);
  expect(laneCards("Quest done")).toHaveLength(23);
  expect(laneCards("Quest done").at(-1)).toBe("q003");
});

test("terminated history stays separate and bounded with ten thousand loaded quests", async () => {
  const stopped = Array.from({ length: 10000 }, (_, index) => ({
    ...quest(index + 1, "terminated"), status: "terminated",
  }));
  const opened: string[] = [];
  await render(<Board quests={[...stopped, quest(10001)]} open={null} onOpen={(id) => opened.push(id)} />);
  expect(laneCards("Terminated")).toHaveLength(10);
  expect(laneCards("Terminated")[0]).toBe("q10000");
  expect(laneCards("Quest done")).toEqual(["q10001"]);
  expect(container.querySelectorAll("[data-nav-item]")).toHaveLength(11);
  const more = container.querySelector<HTMLButtonElement>('[aria-label="Show more in Terminated"]');
  expect(more?.textContent).toBe("Show more (9990)");
  await act(async () => more?.click());
  expect(laneCards("Terminated")).toHaveLength(20);
  await act(async () => container.querySelector<HTMLButtonElement>('[data-nav-item="q10000"]')?.click());
  expect(opened).toEqual(["q10000"]);
});
