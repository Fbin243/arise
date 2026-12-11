import { afterAll, afterEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createApiClient } from "@arise/client";
import { setHttpClient } from "../api";
import { App, ConfigDraftProvider } from "../App";
import { ScopeProvider, useScope } from "../scope";
import { ConfigPage } from "./ConfigPage";
import { RefreshScheduler } from "../live-scheduler";

const window = new Window({ url: "http://config.test" });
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

async function render(handler: (url: URL, init?: RequestInit) => unknown, dashboard = false) {
  const calls: { url: URL; method: string; body: unknown }[] = [];
  setHttpClient(createApiClient("http://config.test", async (input, init) => {
    const url = new URL(String(input));
    calls.push({ url, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null });
    const result = await handler(url, init);
    return result instanceof Response ? result : Response.json(result);
  }));
  window.localStorage.clear();
  window.location.hash = "#/config";
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  cleanup = () => { root.unmount(); client.clear(); container.remove(); };
  await act(async () => root.render(<QueryClientProvider client={client}>
    {dashboard ? <App /> : <ScopeProvider><ConfigDraftProvider><ScopePicker /><ConfigPage /></ConfigDraftProvider></ScopeProvider>}
  </QueryClientProvider>));
  if (dashboard) await waitFor(() => container.querySelector("textarea") !== null, "Config editor");
  else await settle();
  return { container, calls, client };
}

function config(raw: string, scope = "user") {
  return { raw, revision: `rev:${raw}`, scope, repo: scope === "project" ? "project" : null, path: `/${scope}/config.yaml`, exists: true, value: {}, effective: {} };
}
function savedConfig(raw: string) {
  return { ok: true, path: "/user/config.yaml", reloadProblems: [], config: config(raw) };
}
async function settle() { await act(async () => { await Bun.sleep(30); }); }
async function waitFor(ready: () => boolean, label: string) {
  const deadline = Date.now() + 2000;
  while (!ready()) {
    if (Date.now() >= deadline) throw new Error(`Timed out waiting for ${label}`);
    await settle();
  }
}
async function edit(container: ParentNode, raw: string) {
  const area = container.querySelector("textarea");
  if (!area) throw new Error("Missing YAML editor");
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set?.call(area, raw);
    area.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
function saveButton(container: ParentNode) { return container.querySelector<HTMLButtonElement>('form[aria-label="Config editor"] button[type="submit"]'); }

async function clickButton(container: ParentNode, label: string) {
  const button = [...container.querySelectorAll("button")].find((item) => item.textContent?.trim() === label);
  if (!button) throw new Error(`Missing ${label} button`);
  await act(async () => button.click());
}

async function saveShortcut(container: ParentNode, modifier: "ctrlKey" | "metaKey") {
  const event = new Event("keydown", { bubbles: true, cancelable: true });
  Object.defineProperties(event, { key: { value: "s" }, [modifier]: { value: true } });
  await act(async () => container.querySelector("textarea")?.dispatchEvent(event));
  return event.defaultPrevented;
}

function renderDashboard(handler: (url: URL, init?: RequestInit) => unknown) {
  return render((url, init) => {
    if (url.pathname === "/api/config") return handler(url, init);
    if (url.pathname === "/api/status") return { stop: false };
    if (url.pathname === "/api/health/doctor") return { checks: [] };
    if (url.pathname === "/api/repos") return [{ id: "project", name: "Project fixture" }];
    return [];
  }, true);
}

async function visit(container: ParentNode, page: "config" | "quests") {
  const link = container.querySelector<HTMLAnchorElement>(`nav[aria-label="Main"] a[href="#/${page}"]`);
  if (!link) throw new Error(`Missing ${page} sidebar link`);
  await act(async () => link.click());
  await waitFor(() => link.getAttribute("aria-current") === "page", `${page} sidebar route`);
  await settle();
}

async function selectProject(container: ParentNode, label: string) {
  await act(async () => container.querySelector<HTMLButtonElement>('button[role="combobox"][aria-label="Project"]')?.click());
  const option = [...container.querySelectorAll<HTMLElement>('[role="listbox"][aria-label="Project"] [role="option"]')]
    .find((item) => item.querySelector("span:last-child")?.textContent === label);
  if (!option) throw new Error(`Missing project option: ${label}`);
  await act(async () => option.click());
  await settle();
}

const exactYaml = "# Keep this comment\nlimits:\n  maxConcurrent: 4\n";
const originalYaml = "# Original\n";

test("sidebar navigation restores exact unsaved Config YAML without saving", async () => {
  const saved = "model: user/default\n";
  const { container, calls, client } = await renderDashboard(() => config(saved));
  await edit(container, exactYaml);
  const editor = container.querySelector("textarea");
  await visit(container, "quests");
  expect(container.querySelector("main h1")?.textContent).toBe("Quests");
  expect(container.querySelector('textarea[aria-label="Config YAML"]')).toBeNull();
  expect(editor?.isConnected).toBe(false);
  expect(client.getQueryCache().find({ queryKey: ["config"], exact: false })?.getObserversCount()).toBe(0);
  expect(container.querySelector("dialog")).toBeNull();
  await visit(container, "config");
  expect(container.querySelector("textarea")?.value).toBe(exactYaml);
  expect(container.querySelector("form span[role=status]")?.textContent).toBe("Unsaved changes");
  expect(saveButton(container)?.disabled).toBe(false);
  expect(calls.filter((call) => call.method === "PUT")).toHaveLength(0);
});

test("clean Config navigates without a prompt and reads the current saved YAML on return", async () => {
  let raw = originalYaml;
  const { container, calls } = await renderDashboard(() => config(raw));
  expect(saveButton(container)?.disabled).toBe(true);
  await visit(container, "quests");
  expect(container.querySelector("main h1")?.textContent).toBe("Quests");
  expect(container.querySelector("dialog")).toBeNull();
  raw = "# Updated while away\n";
  await visit(container, "config");
  await waitFor(() => container.querySelector("textarea")?.value === raw, "fresh Config YAML");
  expect(container.querySelector("textarea")?.value).toBe(raw);
  expect(saveButton(container)?.disabled).toBe(true);
  expect(calls.some((call) => call.method === "PUT")).toBe(false);
});

test("a successfully saved Config stays clean after a sidebar round trip", async () => {
  let raw = "# Original\n";
  const { container, calls } = await renderDashboard((_url, init) => {
    if (init?.method !== "PUT") return config(raw);
    raw = exactYaml;
    return savedConfig(raw);
  });
  await edit(container, exactYaml);
  await act(async () => saveButton(container)?.click());
  await settle();
  await visit(container, "quests");
  await visit(container, "config");
  expect(container.querySelector("textarea")?.value).toBe(exactYaml);
  expect(container.querySelector("form span[role=status]")?.textContent).toBe("No unsaved changes");
  expect(saveButton(container)?.disabled).toBe(true);
  expect(calls.filter((call) => call.method === "PUT").map((call) => call.body)).toEqual([{ raw: exactYaml, expectedRevision: config(originalYaml).revision }]);
});

test("a save that settles while on Quests clears the submitted draft", async () => {
  let raw = "# Original\n";
  const pending = Promise.withResolvers<unknown>();
  const { container, calls } = await renderDashboard((_url, init) => init?.method === "PUT" ? pending.promise : config(raw));
  await edit(container, exactYaml);
  await act(async () => saveButton(container)?.click());
  await visit(container, "quests");
  expect(container.querySelector("main h1")?.textContent).toBe("Quests");
  expect(container.querySelector('form[aria-label="Config editor"]')).toBeNull();
  expect(container.querySelector("dialog")).toBeNull();
  expect(calls.filter((call) => call.method === "PUT").map((call) => call.body)).toEqual([{ raw: exactYaml, expectedRevision: config(originalYaml).revision }]);
  raw = `${exactYaml}# Server saved\n`;
  pending.resolve(savedConfig(raw));
  await settle();
  expect(container.textContent).toContain("Saved /user/config.yaml");
  await visit(container, "config");
  expect(container.querySelector("textarea")?.value).toBe(raw);
  expect(saveButton(container)?.disabled).toBe(true);
});

test("returning during a pending save keeps the editor locked until the retained draft can be retried", async () => {
  const pending = Promise.withResolvers<unknown>();
  let raw = "# Original\n";
  let attempts = 0;
  const { container, calls } = await renderDashboard((_url, init) => {
    if (init?.method !== "PUT") return config(raw);
    attempts += 1;
    if (attempts === 1) return pending.promise;
    raw = exactYaml;
    return savedConfig(raw);
  });
  await edit(container, exactYaml);
  await act(async () => saveButton(container)?.click());
  await visit(container, "quests");
  await visit(container, "config");
  expect(container.querySelector("textarea")?.value).toBe(exactYaml);
  expect(container.querySelector("textarea")?.disabled).toBe(true);
  expect(saveButton(container)?.disabled).toBe(true);
  pending.resolve(Response.json({ error: "Config unavailable" }, { status: 503 }));
  await settle();
  expect(container.querySelector("textarea")?.value).toBe(exactYaml);
  expect(saveButton(container)?.disabled).toBe(false);
  await act(async () => saveButton(container)?.click());
  await settle();
  const body = { raw: exactYaml, expectedRevision: config(originalYaml).revision };
  expect(calls.filter((call) => call.method === "PUT").map((call) => call.body)).toEqual([body, body]);
  expect(saveButton(container)?.disabled).toBe(true);
});

test("a late save leaves a different scope's draft alone and switching away drops that draft", async () => {
  const pending = Promise.withResolvers<unknown>();
  let userRaw = "# Original user config\n";
  const projectRaw = "# Saved project config\n";
  const { container } = await renderDashboard((url, init) => {
    if (init?.method === "PUT") return pending.promise;
    if (url.searchParams.get("scope") === "project") return config(projectRaw, "project");
    return config(userRaw);
  });
  await edit(container, exactYaml);
  await act(async () => saveButton(container)?.click());
  await visit(container, "quests");
  await selectProject(container, "Project fixture");
  await visit(container, "config");
  expect(container.querySelector("textarea")?.value).toBe(projectRaw);
  const projectDraft = "# Unsaved project config\n";
  await edit(container, projectDraft);
  userRaw = exactYaml;
  pending.resolve(savedConfig(userRaw));
  await settle();
  expect(container.querySelector("textarea")?.value).toBe(projectDraft);
  expect(saveButton(container)?.disabled).toBe(false);
  await visit(container, "quests");
  await selectProject(container, "All projects");
  await selectProject(container, "Project fixture");
  await visit(container, "config");
  expect(container.querySelector("textarea")?.value).toBe(projectRaw);
  expect(saveButton(container)?.disabled).toBe(true);
});

test("reverting to the original baseline after the saved YAML changes clears the retained draft", async () => {
  const baseline = "# Original\n";
  let raw = baseline;
  const { container, client } = await renderDashboard(() => config(raw));
  await edit(container, exactYaml);
  await visit(container, "quests");
  raw = "# Updated while away\n";
  client.setQueryData(["config", "value", "user", null], config(raw));
  await visit(container, "config");
  expect(container.querySelector("textarea")?.value).toBe(exactYaml);
  await edit(container, baseline);
  expect(container.querySelector("textarea")?.value).toBe(raw);
  expect(saveButton(container)?.disabled).toBe(true);
  await visit(container, "quests");
  await visit(container, "config");
  expect(container.querySelector("textarea")?.value).toBe(raw);
});

test("a server read acknowledging the exact draft clears it", async () => {
  let raw = "# Original\n";
  const { container, client } = await renderDashboard(() => config(raw));
  await edit(container, exactYaml);
  raw = exactYaml;
  await act(async () => { await client.invalidateQueries({ queryKey: ["config"] }); });
  await settle();
  expect(saveButton(container)?.disabled).toBe(true);
  await visit(container, "quests");
  raw = "# New server value\n";
  await visit(container, "config");
  await waitFor(() => container.querySelector("textarea")?.value === raw, "fresh Config YAML");
  expect(container.querySelector("textarea")?.value).toBe(raw);
  expect(saveButton(container)?.disabled).toBe(true);
});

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
  const expectedRevision = config(raw).revision;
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
  expect(calls.find((call) => call.method === "PUT")?.body).toEqual({ raw: next, expectedRevision });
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
  expect(await saveShortcut(container, "ctrlKey")).toBe(true);
  await settle();
  const saved = calls.find((call) => call.method === "PUT");
  expect(saved?.url.searchParams.get("scope")).toBe("project");
  expect(saved?.url.searchParams.get("repo")).toBe("project");
  expect(saved?.body).toEqual({ raw: "model: project/default\n", expectedRevision: config("").revision });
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

test("an incoming read is held off while the editor is focused or dirty, then applies without a reload button", async () => {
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
    expect(container.textContent).not.toContain("Updated elsewhere");
    await edit(container, "# local draft\n");
    expect(container.querySelector('[role="status"]')?.textContent).toContain("Updated elsewhere");
    expect([...container.querySelectorAll("button")].some((button) => button.textContent?.includes("reload"))).toBe(false);
    await act(async () => area.blur());
    await settle();
    expect(calls).toHaveLength(2);
    expect(area.value).toBe("# local draft\n");
    defer = false;
    await edit(container, "model: first/default\n");
    await settle();
    expect(calls).toHaveLength(3);
    expect(container.querySelector("textarea")).toBe(area);
    expect(area.value).toBe(raw);
    expect(container.textContent).not.toContain("Updated elsewhere");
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

async function renderStaleConfig() {
  let disk = originalYaml;
  const result = await render((_url, init) => {
    if (init?.method !== "PUT") return config(disk);
    const { raw, expectedRevision } = JSON.parse(String(init.body));
    if (expectedRevision !== config(disk).revision) {
      return Response.json({ error: "Config YAML changed on disk", code: "config_conflict", currentRevision: config(disk).revision }, { status: 409 });
    }
    disk = raw;
    return savedConfig(disk);
  });
  return { ...result, write: (raw: string) => { disk = raw; }, writes: () => result.calls.filter((call) => call.method === "PUT").map((call) => call.body) };
}

test("Save preserves a stale draft and offers confirmed reload without a watcher notice", async () => {
  const { container, calls, client, write, writes } = await renderStaleConfig();
  await edit(container, exactYaml);
  const disk = "# Updated on disk\n";
  write(disk);
  await act(async () => client.setQueryData(["config", "value", "user", null], config("# Background refresh\n")));
  const draft = `${exactYaml}# More edits\n`;
  await edit(container, draft);
  await act(async () => saveButton(container)?.click());
  await settle();
  expect(writes()).toEqual([{ raw: draft, expectedRevision: config(originalYaml).revision }]);
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("Your draft is still intact");
  expect(container.querySelector("textarea")?.value).toBe(draft);
  await clickButton(container, "Reload from disk");
  expect(container.querySelector("dialog")?.getAttribute("aria-label")).toBe("Discard unsaved changes?");
  await clickButton(container, "Discard and reload");
  await settle();
  expect(calls.filter((call) => call.method === "GET")).toHaveLength(2);
  expect(container.querySelector("textarea")?.value).toBe(disk);
  expect(container.querySelector('[role="alert"]')).toBeNull();
});

async function confirmReplace(container: ParentNode) {
  const dialog = container.querySelector("dialog");
  if (!dialog) throw new Error("Missing replacement confirmation");
  await clickButton(dialog, "Replace newer file");
  await settle();
}

test("keyboard saves never authorize replacement, and each new conflict needs confirmation", async () => {
  const { container, write, writes } = await renderStaleConfig();
  await edit(container, exactYaml);
  const first = "# First external change\n";
  write(first);
  expect(await saveShortcut(container, "ctrlKey")).toBe(true);
  await settle();
  expect(await saveShortcut(container, "metaKey")).toBe(true);
  await settle();
  await clickButton(container, "Replace newer file");
  expect(writes()).toHaveLength(2);
  const second = "# Second external change\n";
  write(second);
  await confirmReplace(container);
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("changed on disk");
  expect(container.querySelector("textarea")?.value).toBe(exactYaml);
  await clickButton(container, "Replace newer file");
  await confirmReplace(container);
  expect(writes()).toEqual([originalYaml, originalYaml, first, second].map((raw) => ({ raw: exactYaml, expectedRevision: config(raw).revision })));
  expect(container.querySelector('[role="alert"]')).toBeNull();
  expect(saveButton(container)?.disabled).toBe(true);
});
