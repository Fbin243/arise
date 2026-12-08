import { afterAll, afterEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createApiClient } from "@arise/client";
import { AccountsPanel } from "../AccountsPanel";
import { type Provider, type ProviderProfile, setHttpClient } from "../api";
import { ProviderConnection } from "./ProviderConnection";
import { ProviderFields } from "./ProviderFields";
import { ModelSelect } from "./ModelSelect";
import { SessionGate } from "./SessionGate";
import { ProviderSignInLink } from "./ProviderSignInLink";
import { ProviderProfiles } from "./ProviderProfiles";
import { UsageStatus } from "./UsageStatus";
import { getSettings, resetSettings } from "../settings-store";
import { openSignInWindow, reserveSignInWindow } from "../sign-in-window";
import { groupProviders } from "../provider-groups";

const window = new Window({ url: "http://dashboard.test" });
window.open = () => null;
const original = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  window, document: window.document, navigator: window.navigator, Event: window.Event, IS_REACT_ACT_ENVIRONMENT: true,
})) {
  original.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}
const { createRoot } = await import("react-dom/client");
let cleanup: () => void = () => undefined;
afterEach(() => act(() => { cleanup(); resetSettings(); window.open = () => null; }));
afterAll(async () => {
  for (const [key, descriptor] of original) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  await window.happyDOM.close();
});

const provider: Provider = {
  id: "openai", name: "OpenAI", connected: false,
  methods: [
    { id: "key", kind: "key", label: "API key" },
    { id: "legacy", kind: "oauth", label: "Legacy subscription" },
    { id: "current", kind: "oauth", label: "Browser subscription" },
    { id: "cli", kind: "command", label: "CLI", command: ["provider", "login"] },
    { id: "profile", kind: "external", label: "Profile", form: [{ key: "profile", type: "string", default: "work" }] },
    { id: "env", kind: "env", label: "Environment", names: ["PROVIDER_KEY"] },
  ],
};

async function render(node: ReactNode, handler: (path: string, init?: RequestInit) => unknown = () => ({ attempt: null })) {
  document.documentElement.setAttribute("data-motion", "reduce");
  const calls: { path: string; body: unknown }[] = [];
  setHttpClient(createApiClient("http://dashboard.test",
    async (url, init) => {
      const path = new URL(String(url)).pathname;
      calls.push({ path, body: init?.body ? JSON.parse(String(init.body)) : null });
      const result = await handler(path, init);
      return result instanceof Response ? result : Response.json(result);
    },
  ));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  cleanup = () => { root.unmount(); client.clear(); container.remove(); };
  await act(async () => root.render(<QueryClientProvider client={client}>{node}</QueryClientProvider>));
  return { container, calls };
}

async function click(container: ParentNode, text: string) {
  const button = Array.from(container.querySelectorAll("button")).find((item) => item.textContent?.includes(text) || item.getAttribute("aria-label") === text);
  if (!button) throw new Error(`Button not found: ${text}`);
  await act(async () => button.click());
}

async function settle() {
  await act(async () => { await Bun.sleep(30); });
}

async function fill(container: HTMLDivElement, value: string, selector = "input") {
  const input = container.querySelector<HTMLInputElement>(selector);
  if (!input) throw new Error("Input not found");
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(input, value);
  await act(async () => input.dispatchEvent(new Event("input", { bubbles: true })));
}

test("catalog shows provider logos and no credential forms before selection", async () => {
  const { container } = await render(<AccountsPanel onClose={() => undefined} />, (path) => path.endsWith("provider-profiles") ? [] : [provider]);
  await settle();
  await click(container, "Browse providers");
  expect(container.querySelector("input[type=password]")).toBeNull();
  expect(container.querySelector("img")?.getAttribute("src")).toContain("openai");
  await click(container, "OpenAI");
  expect(container.textContent).toContain("Choose a connection method");
  expect(container.querySelector("input[type=password]")).toBeNull();
  await click(container, "API key");
  expect(container.querySelector("input[type=password]")).not.toBeNull();
  await click(container, "Environment");
  expect(container.querySelector("input[type=password]")).toBeNull();
  expect(container.textContent).toContain("PROVIDER_KEY");
});

test("selecting another method hides the old form and external defaults are submitted", async () => {
  const { container, calls } = await render(<ProviderConnection provider={provider} onBack={() => undefined} />);
  await click(container, "API key");
  expect(container.querySelector("input[type=password]")).not.toBeNull();
  await click(container, "Profile");
  expect(container.querySelector("input[type=password]")).toBeNull();
  await act(async () => container.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  await settle();
  expect(calls[0]?.body).toEqual({ kind: "external", methodId: "profile", answer: { profile: "work" } });
});

test("all OAuth variants remain selectable and failed attempts show instructions and cancellation", async () => {
  const { container, calls } = await render(<ProviderConnection provider={provider} onBack={() => undefined} />, (path) => {
    if (path.includes("/connection/")) return { status: "failed", message: "Access denied" };
    return { attempt: { kind: "oauth", attemptId: "a", url: "https://provider.test", instructions: "Approve this request", needsCode: true } };
  });
  await click(container, "Legacy subscription");
  await settle();
  expect(calls[0]?.body).toMatchObject({ kind: "oauth", methodId: "legacy" });
  expect(container.textContent).toContain("Approve this request");
  expect(container.textContent).toContain("Access denied");
  expect(container.querySelector("a")).toBeNull();
  await click(container, "Cancel sign-in");
  await settle();
  expect(container.textContent).toContain("Browser subscription");
});

test("one OAuth method click reserves and opens the browser without a second Connect click", async () => {
  const popup = new Window();
  Object.defineProperty(popup, "opener", { value: window, writable: true });
  const order: string[] = [];
  const opened: string[] = [];
  window.open = () => { order.push("reserve"); return popup; };
  Object.defineProperty(popup.location, "replace", { value: (url: string) => opened.push(url) });
  try {
    const { container, calls } = await render(<ProviderConnection provider={provider} onBack={() => undefined} />, (path) => {
      if (path.includes("/connection/")) return { status: "pending" };
      order.push("connect");
      return { attempt: { kind: "oauth", attemptId: "one", url: "https://auth.openai.com/authorize", needsCode: false } };
    });
    await fill(container, "Personal ChatGPT", "input[aria-label='Profile name']");
    await click(container, "Browser subscription");
    await settle();
    expect(order).toEqual(["reserve", "connect"]);
    expect(opened).toEqual(["https://auth.openai.com/authorize"]);
    expect(calls.filter((call) => call.path.endsWith("/connect"))).toHaveLength(1);
    expect(calls[0]?.body).toMatchObject({ label: "Personal ChatGPT", methodId: "current" });
    expect(container.textContent).toContain("Open sign-in page");
  } finally { await popup.happyDOM.close(); }
});

test("sign-in windows close on unsafe URLs and connection errors", async () => {
  const popup = new Window();
  Object.defineProperty(popup, "opener", { value: window, writable: true });
  let closed = 0;
  popup.close = () => { closed += 1; };
  window.open = () => popup;
  expect(reserveSignInWindow()?.opener).toBeNull();
  expect(openSignInWindow("javascript:alert(1)", reserveSignInWindow())).toBe(false);
  expect(closed).toBe(1);
  const second = new Window();
  Object.defineProperty(second, "opener", { value: window, writable: true });
  second.close = () => { closed += 1; };
  window.open = () => second;
  const { container } = await render(<ProviderConnection provider={provider} onBack={() => undefined} />,
    () => Response.json({ error: "Connection rejected" }, { status: 503 }));
  await click(container, "Browser subscription");
  await settle();
  expect(closed).toBe(2);
  expect(container.textContent).toContain("Connection rejected");
  await Promise.all([popup.happyDOM.close(), second.happyDOM.close()]);
});

test("desktop automatically dispatches a guarded same-window sign-in link", () => {
  const prototype = window.HTMLAnchorElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(prototype, "click");
  const opened: string[] = [];
  Object.defineProperty(window, "__ARISE_DESKTOP__", { configurable: true, value: true });
  Object.defineProperty(prototype, "click", { configurable: true, value(this: HTMLAnchorElement) { opened.push(`${this.target} ${this.href}`); } });
  try {
    expect(reserveSignInWindow()).toBeNull();
    expect(openSignInWindow("https://auth.openai.com/authorize", null)).toBe(true);
    expect(opened).toEqual(["_self https://auth.openai.com/authorize"]);
  } finally {
    if (descriptor) Object.defineProperty(prototype, "click", descriptor);
    else Reflect.deleteProperty(prototype, "click");
    Reflect.deleteProperty(window, "__ARISE_DESKTOP__");
  }
});

test("command sign-in requires explicit confirmation and supports pending status", async () => {
  const { container, calls } = await render(<ProviderConnection provider={provider} onBack={() => undefined} />, (path) => {
    if (path.includes("/connection/")) return { status: "pending", message: "Approve on device" };
    return { attempt: { kind: "command", attemptId: "cmd" } };
  });
  await click(container, "CLI");
  expect(container.textContent).toContain("provider login");
  expect(calls).toEqual([]);
  await click(container, "Connect with CLI");
  await settle();
  expect(calls[0]?.body).toMatchObject({ kind: "command", methodId: "cli" });
  expect(container.textContent).toContain("Approve on device");
  await click(container, "Check status");
  expect(calls.filter((call) => call.path.includes("/connection/command/"))).toHaveLength(2);
});

test("OAuth paste mode completes through the legacy callback endpoint and returns to method selection", async () => {
  let complete = false;
  const { container, calls } = await render(<ProviderConnection provider={provider} onBack={() => undefined} />, (path) => {
    if (path.endsWith("/complete")) { complete = true; return { ok: true }; }
    if (path.includes("/connection/")) return { status: complete ? "complete" : "pending" };
    return { attempt: { kind: "oauth", attemptId: "paste", url: "https://provider.test", paste: true, needsCode: false } };
  });
  await click(container, "Browser subscription");
  await settle();
  expect(container.querySelector("a")?.href).toBe("https://provider.test/");
  expect(container.textContent).toContain("Paste the callback URL");
  await fill(container, "callback-value");
  await click(container, "Complete sign-in");
  await settle();
  expect(calls.find((call) => call.path.endsWith("/complete"))?.body).toEqual({ code: "callback-value" });
  expect(container.textContent).toContain("Choose a connection method");
});

test("runtime fields render conditional controls without exposing hidden values or unsafe links", async () => {
  const { container } = await render(<ProviderFields fields={[
    { key: "secret", type: "string", hidden: true },
    { key: "name", type: "string", required: true, options: [{ value: "work", label: "Work" }] },
    { key: "count", type: "integer", minimum: 1, maximum: 5 },
    { key: "flag", type: "boolean" },
    { key: "scopes", type: "multiselect", options: [{ value: "read", label: "Read" }] },
    { key: "help", type: "external", url: "https://provider.test/help", title: "Help" },
    { key: "unsafe", type: "external", url: "javascript:alert(1)" },
    { key: "conditional", type: "string", when: [{ key: "flag", op: "eq", value: true }] },
  ]} answer={{ flag: false }} onChange={() => undefined} />);
  expect(container.querySelectorAll("input")).toHaveLength(2);
  expect(container.querySelectorAll('[role="combobox"]')).toHaveLength(2);
  expect(container.querySelectorAll("a")).toHaveLength(1);
  expect(container.querySelector("input[type=number]")?.getAttribute("min")).toBe("1");
});

test("cold provider loading does not show misleading empty counts or no-provider state", async () => {
  const pending = Promise.withResolvers<Provider[]>();
  const { container } = await render(<AccountsPanel onClose={() => undefined} />, (path) => path.endsWith("provider-profiles") ? [] : pending.promise);
  expect(container.querySelector("[data-loading-placeholder]")?.className).toBe("invisible");
  await act(async () => { await Bun.sleep(170); });
  expect(container.textContent).toContain("Loading providers");
  expect(container.textContent).toContain("first launch");
  expect(container.textContent).not.toContain("0 available");
  expect(container.textContent).not.toContain("No providers");
  await act(async () => pending.resolve([provider]));
  await settle();
  expect(container.textContent).toContain("1 available");
  expect(container.textContent).not.toContain("Loading providers");
});

test("model picker shows loading until models arrive instead of opening an empty menu", async () => {
  const pending = Promise.withResolvers<unknown>();
  const { container } = await render(<ModelSelect label="Model" value="openai/current" onChange={() => undefined} />, () => pending.promise);
  expect(container.textContent).toContain("Loading models");
  expect(container.querySelector("[role=combobox]")).toBeNull();
  await act(async () => pending.resolve({ available: [{ ref: "openai/current" }] }));
  await settle();
  expect(container.querySelector("[role=combobox]")?.textContent).toContain("current");
  expect(container.textContent).not.toContain("Loading models");
});

test("model picker errors have retry and recover to an explicit empty state", async () => {
  let failed = true;
  const { container } = await render(<ModelSelect label="Model" value="" onChange={() => undefined} />, () => {
    if (failed) return Response.json({ error: "Runtime unavailable" }, { status: 503 });
    return { available: [] };
  });
  await settle();
  expect(container.textContent).toContain("Runtime unavailable");
  failed = false;
  await click(container, "Retry");
  await settle();
  expect(container.textContent).toContain("No models available");
});

test("unauthenticated web shows sign-in instructions instead of a broken dashboard", async () => {
  const { container, calls } = await render(<SessionGate><p>Private dashboard</p></SessionGate>,
    () => Response.json({ error: "API authentication required" }, { status: 401 }));
  await settle();
  expect(container.textContent).toContain("Sign in to Arise");
  expect(container.textContent).toContain("Open in Browser");
  expect(container.textContent).toContain("arise dashboard");
  expect(container.textContent).not.toContain("Private dashboard");
  expect(calls).toHaveLength(1);
});

test("session gate loads and reconnects after a new dashboard session", async () => {
  const pending = Promise.withResolvers<unknown>();
  let response: unknown = pending.promise;
  const { container } = await render(<SessionGate><p>Private dashboard</p></SessionGate>, () => response);
  expect(container.textContent).toContain("Checking dashboard session");
  expect(container.textContent).not.toContain("Private dashboard");
  await act(async () => pending.resolve(Response.json({ error: "Unauthorized" }, { status: 401 })));
  await settle();
  response = { stop: false };
  await click(container, "Check connection again");
  await settle();
  expect(container.textContent).toContain("Private dashboard");
  expect(container.textContent).not.toContain("Sign in to Arise");
});

test("desktop provider sign-in links use the native new-window handoff", async () => {
  Object.defineProperty(window, "__ARISE_DESKTOP__", { configurable: true, value: true });
  try {
    const { container } = await render(<ProviderSignInLink url="https://auth.openai.com/authorize" />);
    expect(container.querySelector("a")?.target).toBe("arise-external");
    expect(container.querySelector("a")?.href).toBe("https://auth.openai.com/authorize");
  } finally {
    Reflect.deleteProperty(window, "__ARISE_DESKTOP__");
  }
});

test("web sign-in keeps the dashboard open and provides manual copying when clipboard is unavailable", async () => {
  const { container } = await render(<ProviderSignInLink url="https://auth.openai.com/authorize" />);
  expect(container.querySelector("a")?.target).toBe("_blank");
  Object.defineProperty(window.navigator, "clipboard", { configurable: true, value: undefined });
  try {
    await click(container, "Copy sign-in link");
    expect(container.querySelector("input")?.value).toBe("https://auth.openai.com/authorize");
    expect(container.textContent).toContain("Copy this sign-in link manually");
  } finally {
    Reflect.deleteProperty(window.navigator, "clipboard");
  }
});

test("sign-in links can be copied without navigating away", async () => {
  const copied: string[] = [];
  Object.defineProperty(window.navigator, "clipboard", {
    configurable: true, value: { writeText: async (text: string) => { copied.push(text); } },
  });
  try {
    const { container } = await render(<ProviderSignInLink url="https://auth.openai.com/authorize" />);
    await click(container, "Copy sign-in link");
    expect(copied).toEqual(["https://auth.openai.com/authorize"]);
    expect(container.textContent).toContain("Link copied");
    expect(container.querySelector("input")).toBeNull();
  } finally {
    Reflect.deleteProperty(window.navigator, "clipboard");
  }
});

test("session gate reports daemon errors instead of treating them as missing credentials", async () => {
  const { container } = await render(<SessionGate><p>Private dashboard</p></SessionGate>,
    () => Response.json({ error: "Daemon unavailable" }, { status: 503 }));
  await act(async () => { await Bun.sleep(1200); });
  expect(container.textContent).toContain("Daemon unavailable");
  expect(container.textContent).not.toContain("Open in Browser");
  expect(container.textContent).not.toContain("Private dashboard");
});

const savedProfiles: ProviderProfile[] = [
  { id: "personal", provider: "openai", label: "Personal", method: "oauth", active: true, needsAuth: false,
    usage: { status: "available", windows: [{ name: "Primary", usedPercent: 42, resetsAt: 200_000 }], checkedAt: 10 } },
  { id: "work", provider: "openai", label: "Work", method: "key", active: false, needsAuth: false,
    usage: { status: "unavailable", windows: [], checkedAt: 10 } },
  { id: "other", provider: "other", label: "Other", method: "external", active: true, needsAuth: true,
    usage: { status: "unavailable", windows: [], checkedAt: 10 } },
];

test("profiles are grouped by provider, can be renamed and activated, and never fake unknown quota", async () => {
  const profiles = structuredClone(savedProfiles);
  const { container, calls } = await render(<ProviderProfiles providers={[provider]} onAdd={() => undefined} />, (path, init) => {
    if (path.endsWith("/activate")) { for (const profile of profiles) if (profile.provider === "openai") profile.active = profile.id === "work"; return { ok: true }; }
    if (init?.method === "PATCH") { const first = profiles[0]; if (first) first.label = "Home"; return { ok: true }; }
    return profiles;
  });
  await settle();
  expect(container.querySelectorAll("section[aria-label$=profiles]")).toHaveLength(2);
  expect(container.textContent).toContain("42%");
  expect(container.textContent).toContain("Quota unavailable");
  expect(container.textContent).toContain("Sign-in required");
  const name = container.querySelector<HTMLInputElement>("input[aria-label='Name for Personal']");
  expect(name?.value).toBe("Personal");
  await act(async () => name?.focus());
  await fill(container, "Home", "input[aria-label='Name for Personal']");
  await act(async () => name?.blur());
  await settle();
  expect(calls.find((call) => call.path.endsWith("/personal"))?.body).toEqual({ label: "Home" });
  await click(container, "Use Work");
  await settle();
  expect(calls.some((call) => call.path.endsWith("/work/activate"))).toBe(true);
});

test("floating usage popup is opt-in, above page content and can be hidden and shown from the header", async () => {
  let opened = 0;
  const { container, calls } = await render(<><ProviderProfiles providers={[provider]} onAdd={() => undefined} />
    <UsageStatus onOpen={() => { opened += 1; }} /></>, () => savedProfiles);
  await settle();
  expect(document.querySelector("aside")).toBeNull();
  expect(container.querySelector("input[type=checkbox]")).toBeNull();
  await click(container, "Show usage");
  await settle();
  expect(getSettings().usageStatusVisible).toBe(true);
  const popup = document.querySelector("aside");
  expect(container.querySelector("aside")).toBeNull();
  expect(popup?.className).toContain("fixed right-4 z-50");
  expect(popup?.textContent).toContain("42% used");
  expect([...popup?.querySelectorAll('[aria-label="Usage overview"] dd') ?? []].map((item) => item.textContent)).toEqual(["2", "3", "2"]);
  expect(popup?.querySelector("[role=meter] span")?.className).toContain("bg-accent");
  expect(popup?.querySelector("a")?.href).toBe("https://chatgpt.com/codex/settings/usage");
  await click(document, "Manage profiles in Models");
  expect(opened).toBe(1);
  await click(document.querySelector("aside") ?? document, "Hide usage");
  expect(document.querySelector("aside")).toBeNull();
  expect(getSettings().usageStatusVisible).toBe(false);
  await click(container, "Show usage");
  expect(document.querySelector("aside")).not.toBeNull();
  const escape = new Event("keydown", { bubbles: true });
  Object.defineProperty(escape, "key", { value: "Escape" });
  await act(async () => document.querySelector("aside")?.dispatchEvent(escape));
  expect(document.querySelector("aside")).toBeNull();
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Show usage");
  expect(calls.length).toBeGreaterThan(0);
});

test("Anthropic native login remains discoverable, preserves profile names and connects the real integration", async () => {
  const anthropic: Provider = { id: "anthropic", name: "Anthropic", connected: false,
    methods: [{ id: "key", kind: "key", label: "API key" }, { id: "env", kind: "env", label: "Environment variables" }] };
  const native: Provider = { id: "claude-agent", name: "Claude Agent", connected: false,
    methods: [{ id: "claude-login", kind: "command", label: "Claude Pro / Max", command: ["claude", "auth", "login", "--claudeai"] }] };
  const { container, calls } = await render(<AccountsPanel onClose={() => undefined} />, (path) => {
    if (path.endsWith("provider-profiles")) return [];
    if (path.endsWith("/connect")) return { attempt: null };
    return [anthropic, native];
  });
  await settle();
  await click(container, "Browse providers");
  await fill(container, "anthropic", "input[type=search]");
  expect(container.querySelectorAll("button[aria-label^='Configure ']")).toHaveLength(1);
  await click(container, "Configure Anthropic");
  await fill(container, "Claude Work", "input[aria-label='Profile name']");
  expect(container.textContent).toContain("does not offer direct Claude subscription OAuth");
  await click(container, "Claude Pro / Max");
  expect(container.querySelector<HTMLInputElement>("input[aria-label='Profile name']")?.value).toBe("Claude Work");
  expect(container.textContent).toContain("Claude Pro / Max subscription");
  expect(calls.some((call) => call.path.endsWith("/connect"))).toBe(false);
  await click(container, "Connect with Claude Pro / Max");
  await settle();
  expect(calls.find((call) => call.path.endsWith("/connect"))).toMatchObject({
    path: "/api/providers/claude-agent/connect", body: { kind: "command", methodId: "claude-login", label: "Claude Work" },
  });
  expect(calls.some((call) => call.path.includes("/anthropic/connect"))).toBe(false);
});

test("refresh discovers new runtime methods without changing or filtering their forms", async () => {
  let methods = provider.methods.slice(0, 1);
  const { container } = await render(<AccountsPanel onClose={() => undefined} />,
    (path) => path.endsWith("provider-profiles") ? [] : [{ ...provider, methods }]);
  await settle();
  await click(container, "Browse providers");
  await click(container, "Configure OpenAI");
  expect(container.textContent).not.toContain("Browser subscription");
  methods = provider.methods;
  await click(container, "Refresh providers");
  await settle();
  expect(container.textContent).toContain("Browser subscription");
  expect(container.textContent).toContain("Legacy subscription");
  expect(container.textContent).toContain("Environment");
});

test("merged OAuth methods keep their own integration for start, status, completion and cancellation", async () => {
  const grouped = groupProviders([{ ...provider, id: "opencode-go", name: "Go" }])[0];
  if (!grouped) throw new Error("Missing group");
  const { container, calls } = await render(<ProviderConnection provider={grouped} onBack={() => undefined} />, (path) => {
    if (path.includes("/connection/")) return { status: "pending" };
    if (path.endsWith("/complete")) return { ok: true };
    return { attempt: { kind: "oauth", attemptId: "merged", url: "https://provider.test", needsCode: true } };
  });
  await click(container, "Legacy subscription");
  await settle();
  await fill(container, "code", "input[aria-label='Authorization code']");
  await click(container, "Complete sign-in");
  await settle();
  await click(container, "Cancel sign-in");
  await settle();
  expect(calls.filter((call) => !call.path.endsWith("/providers") && !call.path.endsWith("/models") && !call.path.endsWith("/provider-profiles"))
    .every((call) => call.path.startsWith("/api/providers/opencode-go/"))).toBe(true);
  expect(calls.some((call) => call.path.endsWith("/oauth/merged/complete"))).toBe(true);
  expect(calls.filter((call) => call.path.endsWith("/connection/oauth/merged")).length).toBeGreaterThan(1);
});
