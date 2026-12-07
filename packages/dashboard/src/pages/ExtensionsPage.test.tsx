import { afterAll, afterEach, expect, test } from "bun:test";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { createApiClient } from "@arise/client";
import { Window } from "happy-dom";
import { act, type ReactNode, useState } from "react";
import { api, setHttpClient } from "../api";
import { FactsPanel } from "../components/FactsPanel";
import { ToastProvider } from "../components/Toast";
import { PageFindContext } from "../page-find-state";
import { ExtensionsPage } from "./ExtensionsPage";
import { KeysPage } from "./KeysPage";

const window = new Window({ url: "http://extensions.test/#/extensions" });
const original = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  window, document: window.document, Node: window.Node, Element: window.Element, HTMLElement: window.HTMLElement,
  HTMLInputElement: window.HTMLInputElement, HTMLTextAreaElement: window.HTMLTextAreaElement, HTMLButtonElement: window.HTMLButtonElement,
  MutationObserver: window.MutationObserver, Event: window.Event, KeyboardEvent: window.KeyboardEvent,
  getComputedStyle: window.getComputedStyle.bind(window), IS_REACT_ACT_ENVIRONMENT: true,
})) {
  original.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}
const { createRoot } = await import("react-dom/client");
let cleanup = () => undefined;
afterEach(async () => {
  await act(async () => cleanup());
  cleanup = () => undefined;
});
afterAll(async () => {
  for (const [key, descriptor] of original) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  await window.happyDOM.close();
});

const requires = { packs: {}, sources: {}, env: [], bins: [], integrations: [] as string[] };
const permissions = { network: [], workspace: "none", repo: false, secrets: [] };

function pack(id: string, over: Record<string, unknown> = {}) {
  return {
    id, version: "1.0.0", tier: "user", status: "active", enabled: true, description: "", config: {}, configSchema: null,
    provides: {}, requires, problems: [], warnings: [], permissions, origin: "", source: null, commit: null, hash: null,
    explicit: true, dependencies: {}, ...over,
  };
}

function integration(id: string, over: Record<string, unknown> = {}) {
  return {
    id, status: "active", enabled: true, running: false, runtimeError: null, description: "", rawConfig: {}, requiredEnv: [],
    missingEnv: [], problems: [], steps: [], probes: [], events: [], webhooks: [], pack: null, enabledBy: "module",
    conflicts: [], dependents: [], ...over,
  };
}

function serve(integrations: unknown[], packs: unknown[], writes = new Map<string, unknown>()) {
  const methods: string[] = [];
  setHttpClient(createApiClient("http://extensions.test", async (request, init) => {
    methods.push(`${init?.method ?? "GET"} ${new URL(String(request)).pathname}`);
    const path = new URL(String(request)).pathname;
    if (init?.body) writes.set(path, JSON.parse(String(init.body)));
    if (path === "/api/integrations") return Response.json({ items: integrations });
    if (path === "/api/packs") return Response.json({ packs, problems: [] });
    if (path === "/api/packs/outdated") return Response.json({ items: [] });
    if (path === "/api/packs/verify") return Response.json({ results: [] });
    if (path === "/api/keys") return Response.json([]);
    if (path === "/api/keys/TOKEN") return Response.json({ created: true, name: "TOKEN" });
    if (path === "/api/quests/quest/facts") return Response.json({ changed: ["ready"] });
    return Response.json({});
  }));
  return methods;
}

async function render(node: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  cleanup = () => { root.unmount(); client.clear(); container.remove(); };
  await act(async () => root.render(<QueryClientProvider client={client}>{node}</QueryClientProvider>));
  await act(async () => { await Bun.sleep(40); });
  return container;
}

const route = { tab: "extensions", id: null } as const;

async function clickText(parent: ParentNode, label: string) {
  const button = [...parent.querySelectorAll("button")].find((item) => item.textContent === label);
  if (!button) throw new Error(`Missing ${label} button`);
  await act(async () => button.click());
}

async function editField(parent: ParentNode, text: string, selector = "textarea") {
  const field = parent.querySelector(selector);
  if (!field) throw new Error(`Missing ${selector}`);
  const prototype = field.tagName === "TEXTAREA" ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

test("integration and pack config validate in their own headers and send only on Save", async () => {
  const writes = new Map<string, unknown>();
  serve(
    [integration("code", { pack: { id: "arise/code", enabled: true, status: "active" } })],
    [pack("arise/code", { tier: "builtin" })],
    writes,
  );
  const page = await render(<ExtensionsPage route={route} />);
  await clickText(page, "Config");
  await clickText(page, "Pack config");
  const integrationEditor = page.querySelector("[aria-label='code integration config editor']");
  const packEditor = page.querySelector("[aria-label='arise/code pack config editor']");
  if (!integrationEditor || !packEditor) throw new Error("Missing configuration editors");
  for (const editor of [integrationEditor, packEditor]) {
    expect([...editor.querySelectorAll("header button")].map((button) => button.textContent)).toEqual(["Save", "Validate"]);
    await editField(editor, "[");
    await clickText(editor, "Validate");
    expect(editor.querySelector("header [role=status]")?.textContent).toContain("Draft (browser): Validation failed.");
  }
  await editField(integrationEditor, "[1]");
  await editField(packEditor, "[1]");
  await clickText(integrationEditor, "Validate");
  await clickText(packEditor, "Validate");
  expect(integrationEditor.querySelector("header [role=status]")?.textContent).toContain("JSON syntax checked");
  expect(packEditor.querySelector("header [role=status]")?.textContent).toContain("JSON object");
  await editField(packEditor, '{"limit":3}');
  await clickText(packEditor, "Validate");
  expect(packEditor.querySelector("header [role=status]")?.textContent).toContain("JSON object checked");
  expect(writes.size).toBe(0);
  await clickText(integrationEditor, "Save");
  await clickText(packEditor, "Save");
  expect(writes.get("/api/integrations/code/config")).toEqual({ value: [1] });
  expect(writes.get("/api/packs/arise/code/settings")).toEqual({ config: { limit: 3 } });
});

test("Keys shows invalid name drafts inline and clears the error when corrected", async () => {
  serve([], []);
  const page = await render(<KeysPage />);
  const editor = page.querySelector("form[aria-label='Key editor']");
  const nameSelector = "input:not([type=password])";
  const valueSelector = "input[type=password]";
  const name = editor?.querySelector<HTMLInputElement>(nameSelector);
  const value = editor?.querySelector<HTMLInputElement>(valueSelector);
  const save = editor?.querySelector<HTMLButtonElement>("button[type=submit]");
  if (!editor || !name || !value || !save) throw new Error("Missing Keys form controls");
  const message = "Enter a valid environment variable name.";
  expect(editor.textContent).not.toContain(message);
  await editField(editor, "bad-name", nameSelector);
  await editField(editor, "test-value", valueSelector);
  expect(save.disabled).toBe(true);
  expect(name.getAttribute("aria-invalid")).toBe("true");
  const errorId = name.getAttribute("aria-describedby");
  const error = errorId && document.getElementById(errorId);
  if (!error) throw new Error("Missing Name error description");
  expect(error.textContent).toBe(message);
  expect(name.labels?.[0]?.textContent).toBe("Name");
  expect(name.labels?.[0]?.nextElementSibling).toBe(error);
  expect(error.hidden).toBe(false);
  expect(error.getAttribute("aria-live")).toBe("polite");
  await editField(editor, "   ", nameSelector);
  expect(save.disabled).toBe(true);
  expect(name.getAttribute("aria-describedby")).toBe(errorId);
  expect(error.textContent).toBe(message);
  await editField(editor, " TOKEN ", nameSelector);
  expect(editor.textContent).not.toContain(message);
  expect(name.hasAttribute("aria-invalid")).toBe(false);
  expect(name.hasAttribute("aria-describedby")).toBe(false);
  expect(value.value).toBe("test-value");
  expect(save.disabled).toBe(false);
});

test("Facts and Keys keep distinct submit and browser-only validation controls", async () => {
  const writes = new Map<string, unknown>();
  serve([], [], writes);
  const page = await render(<><FactsPanel questId="quest" facts={{ ready: false }} /><KeysPage /></>);
  await clickText(page, "Edit");
  const facts = page.querySelector("form[aria-label='Facts editor']");
  const key = page.querySelector("form[aria-label='Key editor']");
  if (!facts || !key) throw new Error("Missing Facts or Keys editor");
  for (const editor of [facts, key]) {
    expect([...editor.querySelectorAll<HTMLButtonElement>("header button")].map((button) => [button.textContent, button.type])).toEqual([
      ["Save", "submit"], ["Validate", "button"],
    ]);
  }
  await editField(facts, "[]");
  await clickText(facts, "Validate");
  await clickText(key, "Validate");
  expect(facts.querySelector("header [role=status]")?.textContent).toContain("Validation failed");
  expect(key.querySelector("header [role=status]")?.textContent).toContain("valid environment variable name");
  expect(key.querySelector("header [role=status]")?.textContent).toContain("non-empty, single-line value");
  expect(key.querySelector("[aria-live=polite]")?.textContent).toBe("");
  await editField(facts, '{"ready":true}');
  await editField(key, " TOKEN ", "input:not([type=password])");
  await editField(key, "test-value", "input[type=password]");
  expect(key.querySelector("header [role=status]")?.textContent).toBe("");
  await clickText(facts, "Validate");
  await clickText(key, "Validate");
  expect(facts.querySelector("header [role=status]")?.textContent).toContain("JSON object checked");
  expect(key.querySelector("header [role=status]")?.textContent).toContain("Key name and value format checked");
  expect(key.querySelector("header [role=status]")?.textContent).not.toContain("test-value");
  expect(writes.size).toBe(0);
  await clickText(facts, "Save");
  await clickText(key, "Save");
  expect(writes.get("/api/quests/quest/facts")).toEqual({ facts: { ready: true }, replace: false });
  expect(writes.get("/api/keys/TOKEN")).toEqual({ value: "test-value" });
});

function factsEndpoint(facts: Record<string, unknown>) {
  const stored = new Map(Object.entries(facts));
  let rejectWrite = false;
  let reads = 0;
  const request = async (_request: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method !== "PUT") {
      reads++;
      return Response.json({ facts: Object.fromEntries(stored) });
    }
    if (rejectWrite) {
      rejectWrite = false;
      return Response.json({ error: "Save refused" }, { status: 500 });
    }
    const body = JSON.parse(String(init?.body)) as { facts: Record<string, unknown>; replace?: boolean };
    const changed: string[] = [];
    for (const [key, value] of Object.entries(body.facts)) {
      if (value === null) {
        if (stored.delete(key)) changed.push(`-${key}`);
      } else if (JSON.stringify(stored.get(key)) !== JSON.stringify(value)) {
        changed.push(stored.has(key) ? key : `+${key}`);
        stored.set(key, value);
      }
    }
    if (body.replace) {
      for (const key of stored.keys()) {
        if (!Object.hasOwn(body.facts, key) && stored.delete(key)) changed.push(`-${key}`);
      }
    }
    return Response.json({ changed });
  };
  setHttpClient(createApiClient("http://extensions.test", request));
  return {
    stored,
    otherClient: createApiClient("http://extensions.test", request),
    failNextWrite: () => { rejectWrite = true; },
    readCount: () => reads,
  };
}

test("saving a stale Facts draft preserves unrelated concurrent writes", async () => {
  const facts = { items: 13, updated: "old", removed: true };
  const { stored, otherClient } = factsEndpoint(facts);
  const page = await render(<ToastProvider><FactsPanel questId="quest" facts={facts} /></ToastProvider>);
  await clickText(page, "Edit");
  await editField(page, '{"items":14,"updated":"old","removed":true}');
  const concurrent = await otherClient.api.quests[":id"].facts.$put({
    param: { id: "quest" },
    json: { facts: { parallel: "second writer", updated: "new", removed: null } },
  });
  expect(concurrent.status).toBe(200);
  await clickText(page, "Save");
  expect(stored.get("items")).toBe(14);
  expect(stored.get("parallel")).toBe("second writer");
  expect(stored.get("updated")).toBe("new");
  expect(stored.has("removed")).toBe(false);
  expect(page.querySelector("[aria-live=polite]")?.textContent).toBe("Changed items");
});

function FactsFromQuest() {
  const [find, setFind] = useState("items");
  const quest = useQuery({ queryKey: ["quest", "quest"], queryFn: () => api.quest("quest") });
  return (
    <PageFindContext.Provider value={find}>
      <button type="button" onClick={() => setFind("")}>Close find</button>
      <button type="button" onClick={() => void quest.refetch()}>Refresh quest</button>
      {quest.data && <FactsPanel questId="quest" facts={quest.data.facts} />}
    </PageFindContext.Provider>
  );
}

test("a page-find Facts draft keeps its opening baseline across a refetch and failed save", async () => {
  const { stored, otherClient, failNextWrite, readCount } = factsEndpoint({ items: 13 });
  const page = await render(<ToastProvider><FactsFromQuest /></ToastProvider>);
  const field = page.querySelector<HTMLTextAreaElement>("form[aria-label='Facts editor'] textarea");
  expect(field?.value).toContain('"items": 13');
  await clickText(page, "Close find");
  await editField(page, '{"items":14}');

  const concurrent = await otherClient.api.quests[":id"].facts.$put({
    param: { id: "quest" },
    json: { facts: { parallel: "second writer" } },
  });
  expect(concurrent.status).toBe(200);
  await clickText(page, "Refresh quest");
  await act(async () => { await Bun.sleep(20); });
  expect(readCount()).toBe(2);
  expect(field?.value).toBe('{"items":14}');
  failNextWrite();
  await clickText(page, "Save");
  await act(async () => { await Bun.sleep(20); });
  expect(page.querySelector("[role=status]")?.textContent).toBe("Save failed.");
  expect(field?.value).toBe('{"items":14}');
  expect(stored.get("items")).toBe(13);

  await clickText(page, "Save");
  await act(async () => { await Bun.sleep(20); });
  expect(stored.get("items")).toBe(14);
  expect(stored.get("parallel")).toBe("second writer");
  expect(readCount()).toBe(3);
  expect(page.textContent).toContain("2 facts.");
});

test("nests the bundled pack under its integration and lists only other packs below", async () => {
  serve(
    [integration("code", { pack: { id: "arise/code", enabled: true, status: "active" } })],
    [pack("arise/code", { tier: "builtin" }), pack("acme/kit")],
  );
  const page = await render(<ExtensionsPage route={route} />);
  const code = page.querySelector("#extension-code");
  expect(code?.textContent).toContain("bundled pack");
  expect(code?.textContent).toContain("arise/code@1.0.0");
  expect(page.querySelector("#extension-arise\\/code")).toBeNull();
  expect(page.querySelector("#extension-acme\\/kit")?.textContent).toContain("acme/kit@1.0.0");
  expect(page.textContent).toContain("Built-in integrations");
  expect(page.textContent).toContain("Installed packs");
});

test("pack removal waits for confirmation, ignores duplicate submissions, and refreshes after a successful retry", async () => {
  const requests: string[] = [];
  const firstRemoval = Promise.withResolvers<Response>();
  let packs = [pack("sample/alpha"), pack("sample/beta")];
  let packReads = 0;
  setHttpClient(createApiClient("http://extensions.test", async (request, init) => {
    const url = new URL(String(request));
    if (init?.method === "DELETE") {
      requests.push(`${url.pathname}${url.search}`);
      if (requests.length === 1) return firstRemoval.promise;
      packs = packs.filter(({ id }) => id !== "sample/alpha");
      return Response.json({ ok: true, removed: ["sample/alpha"], reloadProblems: [] });
    }
    if (url.pathname === "/api/packs") {
      packReads += 1;
      return Response.json({ packs, problems: [] });
    }
    return Response.json({ items: [] });
  }));

  const page = await render(<ToastProvider><ExtensionsPage route={route} /></ToastProvider>);
  const alpha = page.querySelector("#extension-sample\\/alpha");
  if (!alpha) throw new Error("Missing selected pack");
  const remove = alpha.querySelector<HTMLButtonElement>("button[aria-label=Remove]");
  if (!remove) throw new Error("Missing Remove button");
  const readsBeforeRemoval = packReads;

  await clickText(alpha, "Remove");
  expect(requests).toEqual([]);
  await clickText(alpha, "Cancel");
  expect(alpha.querySelector("dialog")).toBeNull();
  expect(requests).toEqual([]);

  await clickText(alpha, "Remove");
  const form = alpha.querySelector("dialog form");
  if (!form) throw new Error("Missing removal confirmation form");
  await act(async () => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await Bun.sleep(20);
  });
  const request = "/api/packs/sample/alpha?scope=user";
  expect(requests).toEqual([request]);
  expect(remove.disabled).toBe(true);
  expect(packReads).toBe(readsBeforeRemoval);

  await act(async () => {
    firstRemoval.resolve(Response.json({ problems: ["Pack is in use"] }, { status: 409 }));
    await Bun.sleep(20);
  });
  expect(page.querySelector("[aria-live=polite]")?.textContent).toContain("Pack is in use");
  expect(alpha.isConnected).toBe(true);
  expect(remove.disabled).toBe(false);
  expect(packReads).toBe(readsBeforeRemoval);

  await clickText(alpha, "Remove");
  await clickText(alpha, "Remove pack");
  await act(async () => { await Bun.sleep(20); });
  expect(requests).toEqual([request, request]);
  expect(packReads).toBeGreaterThan(readsBeforeRemoval);
  expect(alpha.isConnected).toBe(false);
  expect(page.querySelector("#extension-sample\\/beta")).not.toBeNull();
});

test("shows a conflict alert with a fix action and the dependents of an integration", async () => {
  serve(
    [
      integration("github", {
        enabled: false,
        status: "disabled",
        enabledBy: "pack",
        conflicts: ["packs.arise/github.enabled=false overrides modules.github.enabled=true"],
        dependents: ["acme/kit"],
      }),
    ],
    [pack("acme/kit", { requires: { ...requires, integrations: ["github"] }, warnings: ["pack acme/kit requires integration github, which is not active"] })],
  );
  const page = await render(<ExtensionsPage route={route} />);
  const alert = page.querySelector("#extension-github [role=alert]");
  expect(alert?.textContent).toContain("overrides modules.github.enabled=true");
  expect(alert?.textContent).toContain("Fix: remove pack override");
  expect(page.querySelector("#extension-github")?.textContent).toContain("Used by");
  const kit = page.querySelector("#extension-acme\\/kit");
  expect(kit?.textContent).toContain("Requires integration github, which is disabled.");
  expect(kit?.textContent).toContain("Go to github");
});

test("fixing a conflict patches the integration with its effective state", async () => {
  const methods = serve([integration("github", { enabled: true, conflicts: ["x"] })], []);
  const page = await render(<ExtensionsPage route={route} />);
  const fix = [...page.querySelectorAll("button")].find((b) => b.textContent?.includes("Fix: remove pack override"));
  await act(async () => { fix?.click(); await Bun.sleep(20); });
  expect(methods).toContain("PATCH /api/integrations/github");
  expect(methods.filter((m) => m === "GET /api/packs").length).toBeGreaterThan(1);
});

test("a bundled pack has no switch of its own and 300 installed packs mount one page", async () => {
  const many = Array.from({ length: 300 }, (_, i) => pack(`acme/p${String(i)}`));
  serve([integration("code", { pack: { id: "arise/code", enabled: true, status: "active" } })], [pack("arise/code", { tier: "builtin" }), ...many]);
  const page = await render(<ExtensionsPage route={route} />);
  const labels = [...page.querySelectorAll("#extension-code button")].map((b) => b.textContent);
  expect(labels.filter((label) => label?.includes("Disable") || label?.includes("Enable"))).toHaveLength(1);
  const mounted = page.querySelectorAll("li[id^=extension-acme]").length;
  expect(mounted).toBeGreaterThan(0);
  expect(mounted).toBeLessThan(300);
  expect(page.querySelector("[aria-label='Search packs']")).not.toBeNull();
});

test("a saved integration draft stays visible during a delayed integrations refetch", async () => {
  let finish: ((config: unknown) => void) | undefined;
  let saved = false;
  setHttpClient(createApiClient("http://extensions.test", async (request, init) => {
    const path = new URL(String(request)).pathname;
    if (path === "/api/integrations/code/config" && init?.method === "PUT") {
      saved = true;
      return Response.json({ ok: true, reloadProblems: [], integration: integration("code", { rawConfig: { value: "saved" } }) });
    }
    if (path === "/api/integrations") {
      const rawConfig = saved ? await new Promise((resolve) => { finish = resolve; }) : { value: "old" };
      return Response.json({ items: [integration("code", { rawConfig })] });
    }
    return Response.json({ packs: [], problems: [] });
  }));
  const page = await render(<ExtensionsPage route={route} />);
  const buttonOf = (text: string) => [...page.querySelectorAll("button")].find((button) => button.textContent === text);
  await act(async () => buttonOf("Config")?.click());
  const area = page.querySelector("textarea");
  if (!area) throw new Error("Missing config editor");
  expect(area.value).toContain("old");
  await act(async () => {
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set?.call(area, '{"value":"saved"}');
    area.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    buttonOf("Save")?.click();
    await Bun.sleep(20);
  });
  expect(finish).toBeDefined();
  expect(area.value).toBe('{"value":"saved"}');
  await act(async () => {
    finish?.({ value: "saved" });
    await Bun.sleep(20);
  });
  expect(page.querySelector("textarea")).toBe(area);
  expect(JSON.parse(area.value)).toEqual({ value: "saved" });
});
