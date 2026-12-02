import { afterAll, afterEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createApiClient } from "@arise/client";
import { setHttpClient } from "../api";
import { PageFindSources, type FindSource } from "../page-find-index";
import { StepOutput } from "./StepOutput";

const window = new Window({ url: "http://output.test/" });
const original = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  window, document: window.document, Node: window.Node, NodeFilter: window.NodeFilter, Text: window.Text,
  HTMLElement: window.HTMLElement, HTMLInputElement: window.HTMLInputElement, HTMLTextAreaElement: window.HTMLTextAreaElement,
  getComputedStyle: window.getComputedStyle.bind(window), IS_REACT_ACT_ENVIRONMENT: true,
})) {
  original.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}
const { createRoot } = await import("react-dom/client");
let cleanup = () => undefined;
afterEach(async () => { await act(async () => cleanup()); });
afterAll(async () => {
  for (const [key, descriptor] of original) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  await window.happyDOM.close();
});

async function render(fetcher: (url: string) => Promise<Response>) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  setHttpClient(createApiClient("http://output.test", (input) => fetcher(String(input))));
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const sources = new Set<FindSource>();
  const show = async (quest = "q", step = "s", version = "v1") => {
    await act(async () => root.render(<QueryClientProvider client={client}><PageFindSources.Provider value={sources}>
      <StepOutput key={`${quest}:${step}:${version}`} questId={quest} stepId={step} reference={version} />
    </PageFindSources.Provider></QueryClientProvider>));
  };
  cleanup = () => { root.unmount(); client.clear(); host.remove(); };
  await show();
  const click = async (label: string) => {
    const button = [...host.querySelectorAll("button")].find((node) => node.textContent === label);
    if (!button) throw new Error(`missing button ${label}`);
    await act(async () => { button.click(); await Bun.sleep(20); });
  };
  return { host, sources, show, click };
}

test("fetches only after activation, shows loading, retries errors and collapses without full DOM", async () => {
  let calls = 0;
  let finish: (response: Response) => void = () => undefined;
  const t = await render(() => {
    calls += 1;
    if (calls === 1) return new Promise((resolve) => { finish = resolve; });
    return Promise.resolve(Response.json({ text: `${"x".repeat(11000)}TAIL`, reference: "v1" }));
  });
  expect(calls).toBe(0);
  await t.click("Show full output");
  expect(t.host.textContent).toContain("Loading full output");
  await act(async () => { finish(Response.json({ error: "missing output" }, { status: 404 })); await Bun.sleep(20); });
  expect(t.host.querySelector("[role=alert]")).not.toBeNull();
  await t.click("Retry output");
  expect(t.host.querySelector("pre")?.textContent).toEndWith("TAIL");
  await t.click("Collapse output");
  expect(t.host.querySelector("pre")).toBeNull();
  await t.click("Show full output");
  expect(calls).toBe(2);
  expect(t.host.querySelector("pre")?.textContent).toEndWith("TAIL");
});

test("large loaded output stays fully searchable across window boundaries and while collapsed", async () => {
  const text = `${"a".repeat(11998)}BOUNDARY${"b".repeat(400000)}TAIL`;
  const t = await render(async () => Response.json({ text, reference: "v1" }));
  await t.click("Show full output");
  expect(t.host.querySelector("pre")?.textContent?.length).toBe(12000);
  const source = [...t.sources][0];
  if (!source) throw new Error("missing search source");
  const matches = [...source.matches("BOUNDARY")].flat();
  expect(matches).toHaveLength(1);
  await act(async () => matches[0]?.reveal?.());
  expect(t.host.querySelector("pre")?.textContent).toContain("BOUNDARY");
  expect([...source.matches("BOUNDARY")].flat()[0]?.range?.toString()).toBe("BOUNDARY");
  await t.click("Collapse output");
  expect(t.host.querySelector("pre")).toBeNull();
  const tail = [...source.matches("TAIL")].flat();
  expect(tail).toHaveLength(1);
  await act(async () => tail[0]?.reveal?.());
  expect(t.host.querySelector("pre")?.textContent).toEndWith("TAIL");
  expect(t.host.querySelector("pre")?.textContent?.length).toBeLessThanOrEqual(12000);
});

test("quest, step and version changes isolate late reads and mismatched versions fail closed", async () => {
  let finish: (response: Response) => void = () => undefined;
  const paths: string[] = [];
  const t = await render((url) => {
    paths.push(url);
    if (paths.length === 1) return new Promise((resolve) => { finish = resolve; });
    return Promise.resolve(Response.json({ text: "CURRENT", reference: "v2" }));
  });
  await t.click("Show full output");
  await t.show("other", "next", "v2");
  expect(paths).toHaveLength(1);
  expect(t.host.querySelector("pre")).toBeNull();
  await t.click("Show full output");
  await act(async () => { finish(Response.json({ text: "STALE", reference: "v1" })); await Bun.sleep(20); });
  expect(t.host.querySelector("pre")?.textContent).toBe("CURRENT");
  expect(paths[1]).toEndWith("/api/quests/other/steps/next/output");
  await t.show("q", "s", "v3");
  await t.click("Show full output");
  expect(t.host.querySelector("[role=alert]")?.textContent).toContain("Output changed");
  expect(t.host.querySelector("pre")).toBeNull();
});

test("output windows preserve Unicode characters at their boundaries", async () => {
  const text = `${"a".repeat(11999)}😀${"b".repeat(12000)}尾`;
  const t = await render(async () => Response.json({ text, reference: "v1" }));
  await t.click("Show full output");
  const first = t.host.querySelector("pre")?.textContent ?? "";
  expect(first).toBe("a".repeat(11999));
  await t.click("Next output");
  const second = t.host.querySelector("pre")?.textContent ?? "";
  expect(second).toStartWith("😀");
  await t.click("Next output");
  const third = t.host.querySelector("pre")?.textContent ?? "";
  expect(first + second + third).toBe(text);
  await t.click("Previous output");
  expect(t.host.querySelector("pre")?.textContent).toBe(second);
});
