import { afterAll, afterEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createApiClient } from "@arise/client";
import { setHttpClient } from "../../api";
import { JanitorStatus } from "./JanitorSection";

const window = new Window({ url: "http://janitor.test" });
const original = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  window,
  document: window.document,
  navigator: window.navigator,
  HTMLElement: window.HTMLElement,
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

async function render(body: unknown, status = 200) {
  const calls: string[] = [];
  setHttpClient(
    createApiClient("http://janitor.test", async (_, init) => {
      calls.push(init?.method ?? "GET");
      return Response.json(body, { status });
    }),
  );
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
        <JanitorStatus />
      </QueryClientProvider>,
    ),
  );
  await act(async () => {
    await Bun.sleep(40);
  });
  expect(container.querySelector('[aria-label="Process janitor details"]')).toBeNull();
  const button = container.querySelector<HTMLButtonElement>('button[aria-label^="Process janitor:"]');
  await act(async () => button?.click());
  return { container, calls };
}

test("renders bounded ownership details for a large report without performing writes", async () => {
  const { container, calls } = await render({
    scope: "processes",
    running: false,
    last: {
      dryRun: false,
      scope: "processes",
      completedAt: Date.now(),
      totalActions: 10_000,
      truncated: true,
      counts: { "live-owner": 9999, removed: 1 },
      actions: Array.from({ length: 10_000 }, (_, i) => ({ id: String(i), pid: i + 2, result: "live-owner" })),
      resources: {
        dryRun: false,
        totalActions: 10_000,
        truncated: true,
        counts: { removed: 10_000 },
        actions: Array.from({ length: 10_000 }, (_, i) => ({ id: String(i), pid: i + 2, result: "removed" })),
      },
    },
  });
  expect(container.querySelectorAll("[data-janitor-action]")).toHaveLength(100);
  expect(container.textContent).toContain("10000 records checked");
  expect(container.textContent).toContain("Details truncated");
  expect(container.textContent).toContain("registered filesystem resources");
  expect(container.textContent).toContain("Sessions are not reconciled");
  expect(container.querySelectorAll("[data-janitor-resource]")).toHaveLength(100);
  expect(calls).toEqual(["GET"]);
});

test("distinguishes unavailable services from a healthy janitor without a completed sweep", async () => {
  const unavailable = await render({ error: "ownership reconciliation unavailable" }, 503);
  expect(unavailable.container.querySelector('[role="alert"]')?.textContent).toContain("unavailable");
  await act(cleanup);
  const empty = await render({ scope: "processes", running: true });
  expect(empty.container.textContent).toContain("Reconciliation running");
  expect(empty.container.textContent).toContain("No applied sweep recorded");
  expect(empty.container.querySelector('[role="alert"]')).toBeNull();
});
