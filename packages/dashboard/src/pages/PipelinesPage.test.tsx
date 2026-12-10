import { afterAll, expect, test } from "bun:test";
import { createApiClient } from "@arise/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Window } from "happy-dom";
import { act } from "react";
import { App } from "../App";
import { setHttpClient } from "../api";

const window = new Window({ url: "http://pipelines.test/#/pipelines" });
class EventSourceStub extends window.EventTarget {
  close() {}
}
const original = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({ window, document: window.document, navigator: window.navigator, Event: window.Event,
  MutationObserver: window.MutationObserver, ResizeObserver: window.ResizeObserver, EventSource: EventSourceStub,
  Element: window.Element, HTMLElement: window.HTMLElement, Node: window.Node, IS_REACT_ACT_ENVIRONMENT: true })) {
  original.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}
const { createRoot } = await import("react-dom/client");

afterAll(async () => {
  for (const [key, descriptor] of original) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  await window.happyDOM.close();
});

async function waitFor(ready: () => boolean, label: string) {
  const deadline = Date.now() + 2000;
  while (!ready()) {
    if (Date.now() >= deadline) throw new Error(`Timed out waiting for ${label}`);
    await act(async () => { await Bun.sleep(20); });
  }
}

async function selectProject(picker: HTMLButtonElement, label: string) {
  await act(async () => picker.click());
  const options = document.querySelectorAll<HTMLElement>('[role="listbox"][aria-label="Project"] [role="option"]');
  const option = [...options].find((item) => item.querySelector("span:last-child")?.textContent === label);
  if (!option) throw new Error(`Missing Project option: ${label}`);
  await act(async () => option.click());
}

test("Pipelines labels the shared list and the Project picker reveals project definitions", async () => {
  const pipelineQueries: string[] = [];
  setHttpClient(createApiClient("http://pipelines.test", async (input) => {
    const url = new URL(String(input));
    if (url.pathname === "/api/pipelines") {
      pipelineQueries.push(url.search);
      const project = url.searchParams.get("repo") === "fixture";
      const shared = { id: "shared-workflow", source: "user", enabled: true, value: {}, problems: [] };
      const local = { ...shared, id: "project-workflow", source: "project" };
      return Response.json({ items: project ? [shared, local] : [shared] });
    }
    if (url.pathname === "/api/repos") return Response.json([{ id: "fixture", name: "Fixture project" }]);
    if (url.pathname === "/api/status") return Response.json({ stop: false });
    if (url.pathname === "/api/health/doctor") return Response.json({ checks: [] });
    return Response.json([]);
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><App /></QueryClientProvider>));
    const list = () => container.querySelector('[aria-label="Pipelines list"]')?.textContent;
    const guidance = "Showing shared pipelines. Choose a project in the Project picker to see its pipelines.";
    await waitFor(() => list()?.includes("shared-workflow") === true, "shared pipeline");
    const picker = container.querySelector<HTMLButtonElement>('button[role="combobox"][aria-label="Project"]');
    if (!picker) throw new Error("Missing Project picker");
    expect(pipelineQueries).toEqual([""]);
    expect(list()).not.toContain("project-workflow");
    expect(picker.textContent).toBe("Shared pipelines");
    expect(container.querySelector("main")?.textContent).toContain(guidance);

    await selectProject(picker, "Fixture project");
    await waitFor(() => list()?.includes("project-workflow") === true, "project pipeline");
    expect(pipelineQueries).toEqual(["", "?repo=fixture"]);
    expect(list()).toContain("shared-workflow");
    expect(picker.textContent).toBe("Fixture project");
    expect(container.querySelector("main")?.textContent).not.toContain(guidance);
    expect(container.querySelector('fieldset button[aria-pressed="true"]')?.textContent).toBe("project");

    await selectProject(picker, "Shared pipelines");
    await waitFor(() => list()?.includes("shared-workflow") === true, "shared pipeline after clearing Project");
    expect(list()).not.toContain("project-workflow");
    expect(container.querySelector("main")?.textContent).toContain(guidance);

    await act(async () => container.querySelector<HTMLAnchorElement>('nav[aria-label="Main"] a[href="#/quests"]')?.click());
    await waitFor(() => container.querySelector("main h1")?.textContent === "Quests", "Quests page");
    expect(picker.textContent).toBe("All projects");
  } finally {
    await act(async () => root.unmount());
    client.clear();
    container.remove();
  }
});
