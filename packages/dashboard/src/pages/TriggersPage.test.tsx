import { afterAll, afterEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createApiClient } from "@arise/client";
import { setHttpClient } from "../api";
import { ScopeProvider } from "../scope";
import { changeMatcher } from "../live-changes";
import { RefreshScheduler } from "../live-scheduler";
import { TriggersPage } from "./TriggersPage";

const window = new Window({ url: "http://triggers.test" });
const original = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  window,
  document: window.document,
  navigator: window.navigator,
  Event: window.Event,
  HTMLElement: window.HTMLElement,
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

function entry(id: string, origin: string, owner: string | null) {
  return {
    id,
    source: origin,
    origin,
    owner,
    when: [`${origin}.${id}`],
    ifExpr: null,
    filterScript: null,
    dedupeKey: null,
    debounceMs: null,
    maxWaitMs: null,
    rateLimit: null,
    concurrency: null,
    action: { uses: "pipeline.start" },
  };
}

function compiled(count: number) {
  const generated = Array.from({ length: count }, (_, index) => entry(`cron:job-${String(index)}`, "cron", `job-${String(index)}`));
  return { items: [...generated, entry("mine", "managed", null)], waits: 2 };
}

async function render(count: number) {
  const calls: { path: string; method: string }[] = [];
  setHttpClient(
    createApiClient("http://triggers.test", async (input, init) => {
      const url = new URL(String(input));
      calls.push({ path: url.pathname, method: init?.method ?? "GET" });
      if (url.pathname === "/api/compiled-triggers") return Response.json(compiled(count));
      return Response.json({ items: [], problems: [], warnings: [] });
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
          <TriggersPage route={{ tab: "triggers", id: null }} />
        </ScopeProvider>
      </QueryClientProvider>,
    ),
  );
  await act(async () => {
    await Bun.sleep(40);
  });
  return { container, calls, client, setCount: (value: number) => { count = value; } };
}

test("renders only one page of 5000 generated triggers, read only, and never writes", async () => {
  const { container, calls } = await render(5000);
  const rows = container.querySelectorAll("[data-nav-item]");
  expect(rows.length).toBeGreaterThan(0);
  expect(rows.length).toBeLessThanOrEqual(25);
  expect(container.textContent).toContain("Generated from other files (read only) (5000)");
  expect(container.textContent).toContain("Active waits: 2");
  expect(container.querySelector('[data-derived-detail]')).toBeNull();
  const first = container.querySelector<HTMLButtonElement>("[data-nav-item] button");
  await act(async () => first?.click());
  const detail = container.querySelector('[data-derived-detail]');
  expect(detail?.textContent).toContain("read only");
  expect(detail?.textContent).toContain("Edit at Cron");
  expect(calls.filter((call) => call.method !== "GET")).toEqual([]);
  expect(calls.filter((call) => call.path === "/api/compiled-triggers")).toHaveLength(1);
});

test("shows an empty hint when nothing is generated", async () => {
  const { container } = await render(0);
  expect(container.textContent).toContain("No generated triggers");
  expect(container.textContent).not.toContain("mine");
});

test("a project cron edit refreshes the mounted default-scope compiled triggers", async () => {
  const { container, calls, client, setCount } = await render(0);
  const scheduler = new RefreshScheduler(client, () => true);
  try {
    expect(container.textContent).toContain("No generated triggers");
    setCount(1);
    await act(async () => {
      scheduler.request(changeMatcher('[{"entity":"registry","kind":"cron","entity_id":"job-0","repoId":"project"}]'));
      await Bun.sleep(30);
    });
    expect(container.textContent).toContain("Generated from other files (read only) (1)");
    expect(calls.filter((call) => call.path === "/api/compiled-triggers")).toHaveLength(2);
  } finally {
    scheduler.stop();
  }
});
