import { afterAll, afterEach, expect, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createApiClient } from "@arise/client";
import { Window } from "happy-dom";
import { act, type ReactNode } from "react";
import { setHttpClient } from "../api";
import { ExtensionsPage } from "./ExtensionsPage";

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

function serve(integrations: unknown[], packs: unknown[]) {
  const methods: string[] = [];
  setHttpClient(createApiClient("http://extensions.test", async (request, init) => {
    methods.push(`${init?.method ?? "GET"} ${new URL(String(request)).pathname}`);
    const path = new URL(String(request)).pathname;
    if (path === "/api/integrations") return Response.json({ items: integrations });
    if (path === "/api/packs") return Response.json({ packs, problems: [] });
    if (path === "/api/packs/outdated") return Response.json({ items: [] });
    if (path === "/api/packs/verify") return Response.json({ results: [] });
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
