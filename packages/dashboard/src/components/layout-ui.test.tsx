import { afterAll, afterEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createApiClient } from "@arise/client";
import { setHttpClient, type Quest } from "../api";
import { HealthIndicator } from "./DoctorPanel";
import { Toggle } from "./settings/controls";
import { Board } from "../pages/QuestBoard";
import { Dropdown } from "./Dropdown";
import { LayoutSection } from "./settings/LayoutSection";
import { Segmented } from "./Page";

const window = new Window({ url: "http://layout.test" });
const original = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({ window, document: window.document, Node: window.Node, Element: window.Element, Event: window.Event, IS_REACT_ACT_ENVIRONMENT: true })) {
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

async function render(node: ReactNode) {
  document.documentElement.setAttribute("data-motion", "reduce");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  cleanup = () => { root.unmount(); client.clear(); container.remove(); };
  const update = (next: ReactNode) => act(async () => root.render(<QueryClientProvider client={client}>{next}</QueryClientProvider>));
  await update(node);
  return { container, client, update };
}

test("health warnings render outside layout with bounded scrolling and readable registry problem items", async () => {
  setHttpClient(createApiClient("http://layout.test", async () => Response.json({
    at: 1, status: "warn", checks: [{ id: "registry", label: "Registries", status: "warn",
      detail: "2 problems:\nagent planner needs a model: set model in config.yaml\nagent reviewer needs a model: set model in config.yaml" },
      { id: "daemon", label: "Daemon", status: "ok", detail: "Healthy" }],
  })));
  const { container } = await render(<HealthIndicator health={{ stopped: false, checkedAt: 1, failed: false }} />);
  await act(async () => { await Bun.sleep(30); });
  await act(async () => container.querySelector("button")?.click());
  const popup = document.querySelector("section[role=dialog]");
  expect(container.contains(popup)).toBe(false);
  expect(popup?.className).toContain("fixed");
  expect(popup?.className).toContain("overflow-y-auto");
  expect(popup?.querySelectorAll("li li")).toHaveLength(2);
  expect(popup?.querySelectorAll('ul[aria-label="All health checks"] > li')).toHaveLength(2);
  expect(popup?.querySelector("svg, details, hr")).toBeNull();
  expect(popup?.textContent).toContain("Healthy");
  expect(popup?.textContent).toContain("Re-check");
  expect(popup?.textContent).toContain("Close");
  expect(popup?.textContent).toContain("planner");
  const outside = new Event("pointerdown", { bubbles: true });
  Object.defineProperty(outside, "button", { value: 0 });
  await act(async () => document.body.dispatchEvent(outside));
  expect(document.querySelector("section[role=dialog]")).toBeNull();
});

test("an offline re-check announces the failure without fetching and waits for a fresh report", async () => {
  let calls = 0;
  const next = Promise.withResolvers<Response>();
  setHttpClient(createApiClient("http://layout.test", async () => {
    calls++;
    return calls === 1 ? Response.json({ at: 1, status: "ok", checks: [] }) : next.promise;
  }));
  const { container, client } = await render(<HealthIndicator health={{ stopped: false, checkedAt: 1, failed: false }} />);
  await act(async () => { await Bun.sleep(10); });
  const trigger = container.querySelector("button");
  expect(trigger?.dataset.tone).toBe("success");
  await act(async () => trigger?.click());
  const popup = document.querySelector("section[role=dialog]");
  try {
    await act(async () => onlineManager.setOnline(false));
    expect(trigger?.getAttribute("aria-description")).toBe("System Offline");
    expect(trigger?.dataset.tone).toBe("neutral");
    const recheck = popup?.querySelector<HTMLButtonElement>("button");
    expect(recheck?.disabled).toBe(false);
    await act(async () => recheck?.click());
    expect(calls).toBe(1);
    expect(popup?.querySelector('[role="status"]')?.textContent).toBe("Could not re-check: the browser is offline");
    expect(popup?.textContent).toContain("Last successful check · Stale");
    await act(async () => onlineManager.setOnline(true));
    expect(calls).toBe(2);
    expect(trigger?.getAttribute("aria-description")).toBe("System Unavailable");
    expect(popup?.textContent).toContain("Last successful check · Stale");
    await act(async () => {
      next.resolve(Response.json({ at: 2, status: "ok", checks: [] }));
      await client.refetchQueries({ queryKey: ["doctor"] }, { cancelRefetch: false });
      await Bun.sleep(10);
    });
    expect(popup?.textContent).not.toContain("Last successful check · Stale");
    expect(popup?.querySelector('[role="status"]')?.textContent).toBe("");
    expect(trigger?.getAttribute("aria-description")).toBe("System Unavailable");
  } finally {
    next.resolve(Response.json({ at: 2, status: "ok", checks: [] }));
    await act(async () => onlineManager.setOnline(true));
  }
});

test("daemon status recovery refreshes a retained Doctor report while the browser stays online", async () => {
  const recovered = Promise.withResolvers<Response>();
  let calls = 0;
  setHttpClient(createApiClient("http://layout.test", async () => {
    calls++;
    if (calls === 1) return Response.json({ at: 1, status: "ok", checks: [] });
    if (calls === 2) return Response.json({ error: "Daemon request failed" }, { status: 503 });
    return recovered.promise;
  }));
  const current = { stopped: false, checkedAt: 1, failed: false };
  const { container, client, update } = await render(<HealthIndicator health={current} />);
  await act(async () => { await Bun.sleep(10); });
  const trigger = container.querySelector("button");
  await act(async () => trigger?.click());
  const popup = document.querySelector("section[role=dialog]");
  expect(trigger?.getAttribute("aria-description")).toBe("System Online");
  await update(<HealthIndicator health={{ ...current, failed: true }} />);
  expect(trigger?.getAttribute("aria-description")).toBe("System Unavailable");
  expect(popup?.textContent).toContain("Last successful check · Stale");
  await act(async () => {
    popup?.querySelector("button")?.click();
    await client.refetchQueries({ queryKey: ["doctor"] }, { cancelRefetch: false });
    await Bun.sleep(10);
  });
  expect(popup?.querySelector('[role="status"]')?.textContent).toContain("Daemon request failed");
  await update(<HealthIndicator health={{ stopped: true, checkedAt: 2, failed: false }} />);
  expect(calls).toBe(3);
  expect(trigger?.getAttribute("aria-description")).toBe("System Halted");
  expect(popup?.textContent).toContain("Last successful check · Stale");
  await act(async () => {
    recovered.resolve(Response.json({ at: 2, status: "ok", checks: [] }));
    await client.refetchQueries({ queryKey: ["doctor"] }, { cancelRefetch: false });
    await Bun.sleep(10);
  });
  expect(popup?.textContent).not.toContain("Last successful check · Stale");
  expect(popup?.querySelector('[role="status"]')?.textContent).toBe("");
});

test("a reconnect report becomes current after the failed status check recovers", async () => {
  let calls = 0;
  setHttpClient(createApiClient("http://layout.test", async () => {
    calls++;
    return Response.json({ at: calls, status: "ok", checks: [] });
  }));
  const failed = { stopped: false, checkedAt: 1, failed: true };
  const { container, client, update } = await render(<HealthIndicator health={failed} />);
  await act(async () => { await Bun.sleep(10); });
  const trigger = container.querySelector("button");
  await act(async () => trigger?.click());
  const popup = document.querySelector("section[role=dialog]");
  try {
    await act(async () => onlineManager.setOnline(false));
    expect(trigger?.getAttribute("aria-description")).toBe("System Offline");
    await act(async () => {
      onlineManager.setOnline(true);
      await client.refetchQueries({ queryKey: ["doctor"] }, { cancelRefetch: false });
      await Bun.sleep(10);
    });
    expect(calls).toBe(2);
    expect(popup?.textContent).toContain("Last successful check · Stale");
    await update(<HealthIndicator health={{ ...failed, checkedAt: 2, failed: false }} />);
    expect(trigger?.dataset.tone).toBe("success");
    expect(popup?.textContent).not.toContain("Last successful check · Stale");
    expect(calls).toBe(2);
  } finally {
    await act(async () => onlineManager.setOnline(true));
  }
});

test("kanban lanes size to available space and toggles keep stable geometry", () => {
  const html = renderToStaticMarkup(<Board quests={[]} open={null} onOpen={() => undefined} />);
  expect(html).toContain("@container min-w-0");
  expect(html).toContain("grid-cols-1 @min-[480px]:grid-cols-5");
  expect(html).not.toContain("auto-fit");
  expect(html).not.toContain("--lane-min");
  expect(html).not.toContain("overflow-x-auto");
  expect([...html.matchAll(/<section[^>]*aria-label="([^"]+)"/g)].map((match) => match[1])).toEqual([
    "Penalty zone", "Hunting", "Waiting", "Quest done",
  ]);
  const pending = renderToStaticMarkup(<Board quests={[]} open={null} busy onOpen={() => undefined} />);
  expect(pending).toContain('aria-busy="true"');
  expect(html).not.toContain('aria-busy="true"');
  const layout = renderToStaticMarkup(<LayoutSection />);
  expect(layout).toContain("five equal lanes");
  expect(layout).not.toContain("Lane width");
  const on = renderToStaticMarkup(<Toggle checked name="Compact" onChange={() => undefined} />);
  const off = renderToStaticMarkup(<Toggle checked={false} name="Compact" onChange={() => undefined} />);
  for (const toggle of [on, off]) {
    expect(toggle).toContain("h-6 w-11 shrink-0");
    expect(toggle).toContain("h-6 w-7 items-center justify-center text-center");
    expect(toggle).not.toContain("text-left");
    expect(toggle).not.toContain("overflow");
  }
});

test("segmented toggle text is centered in both selected and unselected options", async () => {
  let selected = "live";
  const { container } = await render(<Segmented label="Live tail" value="live" options={["live", "paused"]} onChange={(value) => { selected = value; }} />);
  const options = container.querySelectorAll("label");
  expect(options).toHaveLength(2);
  for (const option of options) {
    expect(option.className).toContain("inline-flex");
    expect(option.className).toContain("items-center justify-center");
    expect(option.className).toContain("text-center");
  }
  expect(container.querySelector<HTMLInputElement>('input[value="live"]')?.checked).toBe(true);
  await act(async () => container.querySelector<HTMLInputElement>('input[value="paused"]')?.click());
  expect(selected).toBe("paused");
});

test("dropdown options change selection without scrolling the surrounding document", async () => {
  let selected = "";
  const { container } = await render(<Dropdown label="Density" value="normal" options={[
    { value: "normal", label: "Normal" }, { value: "compact", label: "Compact" },
  ]} onChange={(value) => { selected = value; }} />);
  document.documentElement.scrollTop = 40;
  await act(async () => container.querySelector("button")?.click());
  expect(container.querySelector("[role=listbox]")?.className).toContain("overscroll-contain");
  const option = container.querySelectorAll<HTMLElement>("[role=option]")[1];
  await act(async () => option?.click());
  expect(selected).toBe("compact");
  expect(document.documentElement.scrollTop).toBe(40);
  expect(container.querySelector("[role=listbox]")).toBeNull();
});

test("populated narrow lanes wrap metadata and bound badges without imposing a column minimum", () => {
  const quest: Quest = {
    id: "long-quest-identifier", repoId: "r", title: "A long task title that should wrap in its own lane",
    branch: "feature/a-long-branch", slug: "test", stage: "planning", activity: "active", status: "running",
    lane: "working", needsHumanReason: null, worktree: null, pause: null, progress: [], labels: {}, facts: {},
    plan: null, fixLoops: 0, costUsd: 123.45, createdAt: 0, startedAt: null, updatedAt: 0,
  };
  const html = renderToStaticMarkup(<Board quests={[quest]} open={null} onOpen={() => undefined} />);
  expect(html).toContain("flex-wrap items-center gap-x-2");
  expect(html).toContain("min-w-0 max-w-full wrap-anywhere");
  expect(html).toContain("@min-[800px]:p-3");
  expect(html).toContain("long-que");
  expect(html).toContain("$123.45");
});
