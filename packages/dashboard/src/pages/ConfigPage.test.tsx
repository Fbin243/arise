import { afterAll, afterEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createApiClient } from "@arise/client";
import { setHttpClient } from "../api";
import { ScopeProvider, useScope } from "../scope";
import { ConfigPage } from "./ConfigPage";
import { RefreshScheduler } from "../live-scheduler";

const window = new Window({ url: "http://config.test" });
const original = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({ window, document: window.document, navigator: window.navigator, Event: window.Event,
  Element: window.Element, HTMLElement: window.HTMLElement, Node: window.Node, IS_REACT_ACT_ENVIRONMENT: true })) {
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

function ScopePicker() {
  const { setRepo } = useScope();
  return <button type="button" onClick={() => setRepo("project")}>Project scope</button>;
}

async function render(handler: (url: URL, init?: RequestInit) => unknown) {
  const calls: { url: URL; method: string; body: unknown }[] = [];
  setHttpClient(createApiClient("http://config.test", async (input, init) => {
    const url = new URL(String(input));
    calls.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null });
    const result = await handler(url, init);
    return result instanceof Response ? result : Response.json(result);
  }));
  window.localStorage.clear();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  cleanup = () => { root.unmount(); client.clear(); container.remove(); };
  await act(async () => root.render(<QueryClientProvider client={client}><ScopeProvider><ScopePicker /><ConfigPage /></ScopeProvider></QueryClientProvider>));
  await settle();
  return { container, calls, client };
}

function config(raw: string, scope = "user") {
  return { raw, scope, repo: scope === "project" ? "project" : null, path: `/${scope}/config.yaml`, exists: true, value: {}, effective: {} };
}
async function settle() { await act(async () => { await Bun.sleep(30); }); }
async function edit(container: ParentNode, raw: string) {
  const area = container.querySelector("textarea");
  if (!area) throw new Error("Missing YAML editor");
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set?.call(area, raw);
    area.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
function saveButton(container: ParentNode) { return container.querySelector<HTMLButtonElement>('button[type="submit"]'); }

test("Config validates unsaved YAML in its header without submitting or running server rules", async () => {
  const { container, calls } = await render(() => config("model: user/default\n"));
  const form = container.querySelector("form");
  const header = form?.querySelector("header");
  const validate = [...form?.querySelectorAll("button") ?? []].find((button) => button.textContent === "Validate");
  expect([...form?.querySelectorAll("button") ?? []].map((button) => button.textContent)).toEqual(["Save", "Validate"]);
  expect(header?.contains(saveButton(container))).toBe(true);
  expect(header?.contains(validate ?? null)).toBe(true);
  await edit(container, "- not a mapping");
  await act(async () => validate?.click());
  await settle();
  const status = header?.querySelector('[role="status"]');
  expect(status?.textContent).toContain("YAML must be a mapping");
  await edit(container, "limits: { maxConcurrent: -1 }\n");
  expect(status?.textContent).not.toContain("YAML must be a mapping");
  await act(async () => validate?.click());
  await settle();
  expect(status?.textContent).toContain("Draft (browser)");
  expect(status?.textContent).toContain("YAML syntax and mapping checked");
  expect(calls.every((call) => call.method === "GET")).toBe(true);
});

test("Config validates its saved file without writing and labels server diagnostics", async () => {
  const { container, calls } = await render((url) => url.pathname === "/api/registry/validate"
    ? { ok: false, files: 1, problems: [{ path: "model", message: "Unknown model" }] }
    : config("model: unknown/model\n"));
  const validate = [...container.querySelectorAll<HTMLButtonElement>("form header button")].find((button) => button.textContent === "Validate");
  await act(async () => validate?.click());
  await settle();
  expect(container.querySelector("form header [role=status]")?.textContent).toContain("Saved entry: Validation failed.");
  expect(container.querySelector("form header [role=status]")?.textContent).toContain("model: Unknown model");
  expect(calls.filter((call) => call.method !== "GET").map((call) => [call.method, call.url.pathname, call.body])).toEqual([
    ["POST", "/api/registry/validate", { path: "/user/config.yaml" }],
  ]);
});

test("Config renders one scoped YAML editor without schema forms and saves exact text", async () => {
  let raw = '# Config\nmodel: "test/default"\n';
  const { container, calls } = await render((_url, init) => {
    if (init?.method === "PUT") {
      raw = JSON.parse(String(init.body)).raw;
      return { ok: true, path: "/user/config.yaml", reloadProblems: ["Agent needs a model"], config: config(raw) };
    }
    return config(raw);
  });
  expect(container.querySelectorAll("textarea")).toHaveLength(1);
  expect(container.querySelectorAll("input, select")).toHaveLength(0);
  expect(calls.some((call) => call.url.pathname.endsWith("/schema"))).toBe(false);
  expect(container.querySelector("textarea")?.value).toBe(raw);
  expect(saveButton(container)?.disabled).toBe(true);
  const next = "# Keep comments\nlimits: { maxConcurrent: 4 }\n";
  await edit(container, next);
  expect(container.textContent).toContain("Unsaved changes");
  await act(async () => saveButton(container)?.click());
  await settle();
  expect(calls.find((call) => call.method === "PUT")?.body).toEqual({ raw: next });
  expect(container.querySelector("textarea")?.value).toBe(next);
  expect(saveButton(container)?.disabled).toBe(true);
  expect(container.textContent).toContain("Agent needs a model");
});

test("validation failures preserve the draft and a background refresh cannot overwrite edits", async () => {
  const { container, calls, client } = await render((_url, init) => init?.method === "PUT"
    ? Response.json({ error: "config validation failed", problems: ["limits.maxConcurrent must be positive"] }, { status: 422 })
    : config("configVersion: 1\n"));
  const raw = "limits:\n  maxConcurrent: -1\n";
  await edit(container, raw);
  await act(async () => { await client.invalidateQueries({ queryKey: ["config"] }); });
  expect(container.querySelector("textarea")?.value).toBe(raw);
  await act(async () => saveButton(container)?.click());
  await settle();
  expect(container.textContent).toContain("limits.maxConcurrent must be positive");
  expect(container.querySelector("textarea")?.value).toBe(raw);
  expect(saveButton(container)?.disabled).toBe(false);
  expect(calls.filter((call) => call.method === "PUT")).toHaveLength(1);
});

test("switching scope loads only that file and keyboard save uses the selected scope", async () => {
  const { container, calls } = await render((url, init) => {
    const scope = url.searchParams.get("scope") ?? "user";
    if (init?.method === "PUT") return { ok: true, path: `/${scope}/config.yaml`, reloadProblems: [], config: config(JSON.parse(String(init.body)).raw, scope) };
    return config(scope === "user" ? "model: user/default\n" : "", scope);
  });
  await edit(container, "# Unsaved user draft\n");
  await act(async () => container.querySelector("button")?.click());
  await settle();
  expect(container.querySelector("textarea")?.value).toBe("");
  expect(container.textContent).toContain("/project/config.yaml");
  await edit(container, "model: project/default\n");
  const event = new Event("keydown", { bubbles: true, cancelable: true });
  Object.defineProperties(event, { key: { value: "s" }, ctrlKey: { value: true } });
  await act(async () => container.querySelector("textarea")?.dispatchEvent(event));
  await settle();
  const saved = calls.find((call) => call.method === "PUT");
  expect(saved?.url.searchParams.get("scope")).toBe("project");
  expect(saved?.url.searchParams.get("repo")).toBe("project");
  expect(saved?.body).toEqual({ raw: "model: project/default\n" });
  expect(event.defaultPrevented).toBe(true);
});

test("config loading and load errors have clear states and retry", async () => {
  let failed = true;
  const { container } = await render(() => failed ? Response.json({ error: "Config unavailable" }, { status: 503 }) : config(""));
  expect(container.textContent).toContain("Config unavailable");
  expect(container.querySelector("textarea")).toBeNull();
  failed = false;
  const retry = [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("Retry"));
  await act(async () => retry?.click());
  await settle();
  expect(container.querySelector("textarea")?.value).toBe("");
});

test("an incoming read is held off after focusing the editor, until explicitly discarding a dirty draft", async () => {
  let defer = false;
  let raw = "model: first/default\n";
  let complete: ((result: unknown) => void) | undefined;
  const { container, client, calls } = await render(() => {
    if (defer) return new Promise((resolve) => { complete = resolve; });
    return config(raw);
  });
  const scheduler = new RefreshScheduler(client, () => true);
  const area = container.querySelector("textarea");
  if (!area) throw new Error("Missing YAML editor");
  try {
    defer = true;
    await act(async () => scheduler.request((key) => key[0] === "config"));
    expect(calls).toHaveLength(2);
    await act(async () => area.focus());
    raw = "model: disk/default\n";
    complete?.(config(raw));
    await settle();
    expect(area.value).toBe("model: first/default\n");
    expect(container.querySelector('[role="status"]')?.textContent).toContain("Updated");
    await edit(container, "# local draft\n");
    const reload = [...container.querySelectorAll("button")].find((button) => button.textContent === "Updated, reload");
    await act(async () => reload?.click());
    expect(container.querySelector("dialog")?.getAttribute("aria-label")).toBe("Discard unsaved changes?");
    expect(calls).toHaveLength(2);
    defer = false;
    const confirm = container.querySelector<HTMLButtonElement>('dialog button[type="submit"]');
    await act(async () => confirm?.click());
    await settle();
    expect(calls).toHaveLength(3);
    expect(container.querySelector("textarea")).toBe(area);
    expect(area.value).toBe(raw);
    expect(saveButton(container)?.disabled).toBe(true);
  } finally {
    scheduler.stop();
  }
});

test("pristine config adopts a newer server value without replacing its editor", async () => {
  let raw = "# first read\n";
  const { container, client } = await render(() => config(raw));
  const area = container.querySelector("textarea");
  raw = "# edited elsewhere\n";
  const scheduler = new RefreshScheduler(client, () => true);
  try {
    await act(async () => scheduler.request((key) => key[0] === "config"));
    await settle();
    expect(container.querySelector("textarea")).toBe(area);
    expect(area?.value).toBe(raw);
    expect(saveButton(container)?.disabled).toBe(true);
  } finally {
    scheduler.stop();
  }
});
