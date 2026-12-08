import { afterAll, afterEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createApiClient } from "@arise/client";
import { setHttpClient, type Quest } from "../api";
import { ScopeProvider } from "../scope";
import { QuestsPage } from "./QuestsPage";

const window = new Window({ url: "http://quests.test" });
const original = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  window,
  document: window.document,
  navigator: window.navigator,
  Event: window.Event,
  HTMLElement: window.HTMLElement,
  HTMLInputElement: window.HTMLInputElement,
  MutationObserver: window.MutationObserver,
  IS_REACT_ACT_ENVIRONMENT: true,
})) {
  original.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}
const { createRoot } = await import("react-dom/client");
let cleanup = () => undefined;
afterEach(() => act(cleanup));
afterAll(async () => {
  for (const [key, descriptor] of original) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  await window.happyDOM.close();
});

function session(index: number) {
  return {
    sessionId: `s${String(index)}`,
    questId: `q${String(index)}`,
    questTitle: `Quest ${String(index)}`,
    pipeline: "p",
    step: "work",
    bot: "builder",
    model: "m/x",
    runs: 1,
    tokens: 10,
    usd: 0.01,
    firstAt: 1,
    lastAt: 2,
  };
}

async function render(quests: Quest[] = []) {
  const paths: string[] = [];
  setHttpClient(
    createApiClient("http://quests.test", async (input) => {
      const url = new URL(String(input));
      paths.push(url.pathname);
      if (url.pathname === "/api/sessions") return Response.json(Array.from({ length: 1000 }, (_, index) => session(index)));
      if (url.pathname === "/api/quests") return Response.json(quests);
      return Response.json([]);
    }),
  );
  window.localStorage.clear();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  cleanup = () => {
    root.unmount();
    client.clear();
    container.remove();
  };
  await act(async () =>
    root.render(
      <QueryClientProvider client={client}>
        <ScopeProvider>
          <QuestsPage route={{ tab: "quests", id: null }} />
        </ScopeProvider>
      </QueryClientProvider>,
    ),
  );
  await act(async () => {
    await Bun.sleep(30);
  });
  return { container, paths };
}

function toggle(container: HTMLElement, name: string): HTMLButtonElement | undefined {
  return [...container.querySelectorAll<HTMLButtonElement>('[aria-label="Quests view"] button')].find((button) => button.textContent === name);
}

test("the board view never queries sessions; the sessions view windows 1000 of them", async () => {
  const { container, paths } = await render();
  expect(paths).not.toContain("/api/sessions");
  expect(toggle(container, "Board")?.getAttribute("aria-pressed")).toBe("true");
  await act(async () => toggle(container, "Sessions")?.click());
  await act(async () => {
    await Bun.sleep(30);
  });
  expect(paths.filter((path) => path === "/api/sessions")).toHaveLength(1);
  expect(container.querySelector('input[aria-label="Search sessions"]')).not.toBeNull();
  const rows = container.querySelectorAll("[data-nav-item]");
  expect(rows.length).toBeGreaterThan(0);
  expect(rows.length).toBeLessThanOrEqual(100);
  await act(async () => toggle(container, "Board")?.click());
  expect(container.querySelector('input[aria-label="Search sessions"]')).toBeNull();
  expect(container.querySelector('input[aria-label="Search quests"]') ?? container.textContent).toBeTruthy();
});

test("the terminated lane filter keeps stopped history searchable without showing successful quests", async () => {
  const stopped: Quest = {
    id: "stopped", repoId: null, title: "Stopped task", branch: null, slug: "stopped", stage: "work",
    activity: "idle", status: "terminated", lane: "terminated", needsHumanReason: null, worktree: null,
    pause: null, progress: [], labels: {}, facts: {}, plan: null, fixLoops: 0, costUsd: 0, createdAt: 0, startedAt: 0, updatedAt: 0,
  };
  const { container } = await render([stopped, { ...stopped, id: "finished", title: "Finished task", status: "done", lane: "done" }]);
  expect(container.querySelector('[data-nav-item="stopped"]')).not.toBeNull();
  expect(container.querySelector('[data-nav-item="finished"]')).not.toBeNull();
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Lane"]')?.click());
  const option = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((element) => element.querySelector("span:last-child")?.textContent === "Terminated");
  expect(option).toBeDefined();
  await act(async () => option?.click());
  expect(container.querySelector('[data-nav-item="stopped"]')).not.toBeNull();
  expect(container.querySelector('[data-nav-item="finished"]')).toBeNull();
  const search = container.querySelector<HTMLInputElement>('input[aria-label="Search quests"]');
  if (!search) throw new Error("Missing quest search");
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(search, "missing");
    search.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(container.textContent).toContain("No matching quests");
});
