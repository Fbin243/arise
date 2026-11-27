import { afterAll, afterEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createApiClient } from "@arise/client";
import { AccountsPanel } from "../AccountsPanel";
import { setHttpClient, type ModelPricesView } from "../api";
import { ModelPrices } from "./ModelPrices";

const window = new Window({ url: "http://prices.test" });
const original = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  window, document: window.document, navigator: window.navigator, Event: window.Event, Node: window.Node, HTMLElement: window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true,
})) {
  original.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}
const { createRoot } = await import("react-dom/client");
let cleanup = () => undefined;
afterEach(() => act(() => cleanup()));
afterAll(async () => {
  for (const [key, descriptor] of original) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  await window.happyDOM.close();
});

const catalog: ModelPricesView = {
  source: "https://models.dev/api.json", fetchedAt: 1234,
  rates: [
    { provider: "p", model: "Alpha", release_date: "2026-01-01", cost: { input: 0, output: 10, cache_read: 0.25, cache_write: 2,
      tiers: [{ tier: { type: "context", size: 200_000 }, input: 4, output: 20, cache_read: 0.5, cache_write: 4 }] } },
    { provider: "q", model: "Beta", release_date: "2026-11-20", cost: { input: 3, output: 4, cache_read: 0.1, cache_write: 1, tiers: [] } },
    { provider: "p", model: "Unknown", cost: { input: 8, output: 9, tiers: [] } },
  ],
};
const emptyCatalog: ModelPricesView = { source: catalog.source, fetchedAt: null, rates: [] };

async function render(node: ReactNode, handler: (path: string) => unknown = () => catalog) {
  document.documentElement.setAttribute("data-motion", "reduce");
  const calls: string[] = [];
  setHttpClient(createApiClient("http://prices.test", async (url) => {
    const path = new URL(String(url)).pathname;
    calls.push(path);
    const response = await handler(path);
    return response instanceof Response ? response : Response.json(response);
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  cleanup = () => { root.unmount(); client.clear(); container.remove(); };
  await act(async () => root.render(<QueryClientProvider client={client}>{node}</QueryClientProvider>));
  await settle();
  return { container, calls };
}

async function settle() {
  await act(async () => { await Bun.sleep(30); });
}

async function click(container: ParentNode, label: string) {
  const target = Array.from(container.querySelectorAll("button")).find((item) => item.textContent?.includes(label) || item.getAttribute("aria-label") === label);
  if (!target) throw new Error(`Missing button: ${label}`);
  await act(async () => target.click());
  await settle();
}

async function fill(container: ParentNode, text: string) {
  const input = container.querySelector("input");
  if (!input) throw new Error("Missing search");
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(input, text);
  await act(async () => input.dispatchEvent(new Event("input", { bubbles: true })));
}

test("shows actual rates, zero and missing data distinctly, plus expandable context tiers", async () => {
  const { container, calls } = await render(<ModelPrices />);
  expect(container.textContent).toContain("USD / 1M tokens");
  expect(container.textContent).toContain("$0");
  expect(container.querySelector('dl[aria-label="Release date"] dd')?.textContent).toBe("2026-11-20");
  expect(container.textContent).not.toContain("Unavailable");
  expect(container.textContent).toContain("Context > 200,000 tokens");
  expect(container.querySelector("details")).not.toBeNull();
  expect(container.textContent).toContain("saved in this daemon’s database");
  expect(container.querySelector("time")?.dateTime).toBe(new Date(1234).toISOString());
  await click(container, "Refresh prices");
  expect(calls.filter((path) => path === "/api/model-prices")).toHaveLength(2);
  expect(calls).not.toContain("/api/models");
});

test("searches and clears an empty filter and sorts prices with unavailable last", async () => {
  const { container } = await render(<ModelPrices />);
  await fill(container, "absent");
  expect(container.textContent).toContain("No matching models");
  await click(container, "Clear filters");
  expect(container.querySelectorAll("li")).toHaveLength(3);
  await click(container, "Sort");
  const option = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).find((item) => item.textContent?.includes("Lowest output price"));
  if (!option) throw new Error("Missing sort option");
  await act(async () => option.click());
  expect(container.querySelector("li")?.textContent).toContain("Beta");
  await click(container, "Provider");
  const provider = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).find((item) => item.textContent?.endsWith("q"));
  if (!provider) throw new Error("Missing provider option");
  await act(async () => provider.click());
  expect(container.querySelectorAll("li")).toHaveLength(1);
  expect(container.querySelector("li")?.textContent).toContain("Beta");
});

test("announces pending requests and keeps the catalog visible while refreshing", async () => {
  const first = Promise.withResolvers<ModelPricesView>();
  const refresh = Promise.withResolvers<ModelPricesView>();
  let requests = 0;
  const { container } = await render(<ModelPrices />, () => ++requests === 1 ? first.promise : refresh.promise);
  expect(container.textContent).toContain("Loading model prices…");
  expect(container.querySelector("button")?.disabled).toBe(true);
  await act(async () => first.resolve(catalog));
  await settle();
  await click(container, "Refresh prices");
  expect(container.textContent).toContain("Refreshing prices…");
  expect(container.querySelectorAll("li")).toHaveLength(3);
  expect(container.querySelector("button")?.disabled).toBe(true);
  await act(async () => refresh.resolve(emptyCatalog));
  await settle();
  expect(container.textContent).toContain("No saved model prices");
  expect(container.querySelector("button")?.disabled).toBe(false);
});

test("handles an empty catalog and recoverable errors", async () => {
  let fail = true;
  const { container } = await render(<ModelPrices />, () => fail ? Response.json({ error: "Prices unavailable" }, { status: 503 }) : emptyCatalog);
  expect(container.textContent).toContain("Prices unavailable");
  fail = false;
  await click(container, "Refresh prices");
  expect(container.textContent).toContain("No saved model prices");
  expect(container.textContent).not.toContain("Clear filters");
});

test("loads prices only after opening its Models view and returns to existing views", async () => {
  const { container, calls } = await render(<AccountsPanel onClose={() => undefined} />, (path) => path === "/api/model-prices" ? catalog : []);
  expect(calls).not.toContain("/api/model-prices");
  await click(container, "Model prices");
  expect(calls).toContain("/api/model-prices");
  expect(container.querySelector('[aria-pressed="true"]')?.textContent).toBe("Model prices");
  await click(container, "Browse providers");
  expect(container.querySelector("#model-prices-title")).toBeNull();
  expect(container.querySelector('[aria-pressed="true"]')?.textContent).toBe("Browse providers");
});

test("defaults to newest release, displays reported dates and allows the other sorts", async () => {
  const { container } = await render(<ModelPrices />);
  const names = () => Array.from(container.querySelectorAll('ul[aria-label="Model prices"] h4')).map((item) => item.textContent);
  expect(names()).toEqual(["Beta", "Alpha", "Unknown"]);
  expect(container.textContent).toContain("Newest release");
  expect(container.querySelector<HTMLTimeElement>('li time')?.dateTime).toBe("2026-11-20");
  expect(container.querySelector('li time')?.textContent).toBe("2026-11-20");
  const unknown = Array.from(container.querySelectorAll("li")).find((row) => row.querySelector("h4")?.textContent === "Unknown");
  expect(unknown?.querySelector('dl[aria-label="Release date"] dd')?.textContent).toBe("-");
  await click(container, "Sort");
  const option = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]')).find((item) => item.textContent?.includes("Model name"));
  if (!option) throw new Error("Missing name sort option");
  await act(async () => option.click());
  expect(names()).toEqual(["Alpha", "Beta", "Unknown"]);
});

test("groups price pairs with slash separators and puts release dates in their own column", async () => {
  const { container } = await render(<ModelPrices />);
  const rows = Array.from(container.querySelectorAll('ul[aria-label="Model prices"] > li'));
  const values = (root: ParentNode | undefined) => Array.from(root?.querySelectorAll("dd") ?? []).map((item) => item.textContent);
  expect(Array.from(rows[0]?.querySelectorAll("dt") ?? []).map((item) => item.textContent))
    .toEqual(["Input / Output", "Cache read / Write", "Release date"]);
  expect(values(rows[0])).toEqual(["$3 / $4", "$0.1 / $1", "2026-11-20"]);
  const alpha = rows.find((row) => row.querySelector("h4")?.textContent === "Alpha");
  expect(values(alpha)).toEqual(["$0 / $10", "$0.25 / $2", "2026-01-01", "$4 / $20", "$0.5 / $4"]);
  expect(alpha?.querySelector("h4")?.parentElement?.querySelector("time")).toBeNull();
  expect(alpha?.querySelector('dl[aria-label="Release date"] time')?.getAttribute("datetime")).toBe("2026-01-01");
  expect(alpha?.querySelector("details time")).toBeNull();
  expect(values(rows[2])).toEqual(["$8 / $9", "- / -", "-"]);
  expect(rows[2]?.querySelector('dl[aria-label="Release date"] time')).toBeNull();
});
