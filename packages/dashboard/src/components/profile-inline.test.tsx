import { afterAll, afterEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createApiClient } from "@arise/client";
import { setHttpClient, type Provider, type ProviderProfile } from "../api";
import { updateSettings } from "../settings-store";
import { ProviderProfiles } from "./ProviderProfiles";
import { UsageStatus } from "./UsageStatus";

const window = new Window({ url: "http://inline.test" });
window.open = () => null;
const original = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  window, document: window.document, navigator: window.navigator, Event: window.Event, IS_REACT_ACT_ENVIRONMENT: true,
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

const provider: Provider = { id: "openai", name: "OpenAI", connected: true, methods: [{ id: "web", kind: "oauth", label: "Browser" }] };
const usage = { status: "unavailable" as const, windows: [], checkedAt: 1 };
const profiles: ProviderProfile[] = [
  { id: "home", provider: "openai", label: "Home", active: true, needsAuth: false, method: "oauth", usage },
  { id: "work", provider: "openai", label: "Work", active: false, needsAuth: false, method: "oauth", usage },
];

interface Call { path: string; method: string; body: unknown }

async function render(node: ReactNode, state: { autoSwitch: boolean } = { autoSwitch: false }) {
  document.documentElement.setAttribute("data-motion", "reduce");
  const calls: Call[] = [];
  setHttpClient(createApiClient("http://inline.test", async (url, init) => {
    const path = new URL(String(url)).pathname;
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    calls.push({ path, method, body });
    if (path.endsWith("/provider-profiles/settings")) {
      if (method === "PUT") state.autoSwitch = body.autoSwitch;
      return Response.json({ autoSwitch: state.autoSwitch });
    }
    if (path.endsWith("/provider-profiles")) return Response.json(profiles);
    return Response.json({ ok: true });
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  cleanup = () => { root.unmount(); client.clear(); container.remove(); };
  await act(async () => root.render(<QueryClientProvider client={client}>{node}</QueryClientProvider>));
  await settle();
  return { container, calls };
}

async function settle() { await act(async () => { await Bun.sleep(30); }); }
function buttons(container: ParentNode, label: string) {
  return [...container.querySelectorAll("button")].filter((item) => item.getAttribute("aria-label") === label);
}
async function click(container: ParentNode, label: string) {
  const button = buttons(container, label)[0] ?? [...container.querySelectorAll("button")].find((item) => item.textContent?.trim() === label);
  if (!button) throw new Error(`Button not found: ${label}`);
  await act(async () => button.click());
  await settle();
}
function nameInput(container: ParentNode, label: string) {
  const input = container.querySelector<HTMLInputElement>(`input[aria-label='Name for ${label}']`);
  if (!input) throw new Error(`Name input not found: ${label}`);
  return input;
}
async function type(input: HTMLInputElement, value: string) {
  await act(async () => input.focus());
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(input, value);
  await act(async () => input.dispatchEvent(new Event("input", { bubbles: true })));
}
async function press(input: HTMLInputElement, key: string) {
  const event = new Event("keydown", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "key", { value: key });
  await act(async () => input.dispatchEvent(event));
  await settle();
  return event;
}
const patches = (calls: Call[]) => calls.filter((call) => call.method === "PATCH");

test("profile rows are compact: no long note, no edit toggle and only icon actions", async () => {
  const { container } = await render(<ProviderProfiles providers={[provider]} onAdd={() => undefined} />);
  expect(container.textContent).not.toContain("Profiles appear after a successful connection");
  expect(container.textContent).not.toContain("shared Claude Code sessions");
  expect(buttons(container, "Edit Home")).toHaveLength(0);
  expect(buttons(container, "Save name")).toHaveLength(0);
  expect(buttons(container, "Use Home")).toHaveLength(0);
  expect(buttons(container, "Use Work")).toHaveLength(1);
  expect(buttons(container, "Sign in again to Home")).toHaveLength(1);
  expect(buttons(container, "Delete Work")).toHaveLength(1);
  expect(container.querySelectorAll("form")).toHaveLength(0);
});

test("name input saves on Enter and on blur only when changed", async () => {
  const { container, calls } = await render(<ProviderProfiles providers={[provider]} onAdd={() => undefined} />);
  const input = nameInput(container, "Home");
  await act(async () => input.focus());
  await act(async () => input.blur());
  expect(patches(calls)).toHaveLength(0);
  await type(input, "  Personal  ");
  await press(input, "Enter");
  expect(patches(calls).map((call) => [call.path, call.body])).toEqual([["/api/providers/openai/profiles/home", { label: "Personal" }]]);
  const work = nameInput(container, "Work");
  await type(work, "Office");
  await act(async () => work.blur());
  expect(patches(calls)).toHaveLength(2);
  expect(patches(calls)[1]?.body).toEqual({ label: "Office" });
});

test("Escape reverts the typed name without saving and is consumed before page dismissal", async () => {
  const { container, calls } = await render(<ProviderProfiles providers={[provider]} onAdd={() => undefined} />);
  const input = nameInput(container, "Home");
  await type(input, "Discarded");
  expect(input.value).toBe("Discarded");
  const event = await press(input, "Escape");
  expect(event.defaultPrevented).toBe(true);
  expect(input.value).toBe("Home");
  expect(patches(calls)).toHaveLength(0);
  await type(input, "   ");
  await act(async () => input.blur());
  expect(input.value).toBe("Home");
  expect(patches(calls)).toHaveLength(0);
});

test("a rejected rename restores the saved name and shows the error", async () => {
  const { container } = await render(<ProviderProfiles providers={[provider]} onAdd={() => undefined} />);
  setHttpClient(createApiClient("http://inline.test", async (url, init) => {
    if (init?.method === "PATCH") return Response.json({ error: "Name taken" }, { status: 409 });
    return Response.json(String(url).endsWith("/settings") ? { autoSwitch: false } : profiles);
  }));
  const input = nameInput(container, "Home");
  await type(input, "Work");
  await press(input, "Enter");
  expect(input.value).toBe("Home");
  expect(container.querySelector("[role=alert]")?.textContent).toContain("Name taken");
});

test("use, sign in again and delete are icon actions with confirmation for deletion", async () => {
  const reauth: ProviderProfile[] = [];
  const { container, calls } = await render(<ProviderProfiles providers={[provider]} onAdd={() => undefined} onReauth={(item) => reauth.push(item)} />);
  await click(container, "Use Work");
  expect(calls.some((call) => call.path.endsWith("/work/activate"))).toBe(true);
  await click(container, "Sign in again to Home");
  expect(reauth.map((item) => item.label)).toEqual(["Home"]);
  await type(nameInput(container, "Home"), "Renamed");
  await click(container, "Sign in again to Home");
  expect(reauth.at(-1)?.label).toBe("Renamed");
  await click(container, "Delete Work");
  expect(calls.some((call) => call.method === "DELETE")).toBe(false);
  expect(document.querySelector("dialog")?.getAttribute("aria-label")).toBe("Delete Work?");
  await click(document.querySelector("dialog") ?? document, "Delete profile");
  expect(calls.find((call) => call.method === "DELETE")?.path).toBe("/api/providers/openai/profiles/work");
});

test("usage refresh is one global action that refetches every profile once", async () => {
  const { container, calls } = await render(<ProviderProfiles providers={[provider]} onAdd={() => undefined} />);
  expect(buttons(container, "Refresh usage")).toHaveLength(1);
  expect(buttons(container, "Refresh profiles")).toHaveLength(0);
  const before = calls.filter((call) => call.path.endsWith("/provider-profiles")).length;
  await click(container, "Refresh usage");
  expect(calls.filter((call) => call.path.endsWith("/provider-profiles")).length).toBe(before + 1);
});

test("usage popup has a single refresh action and no per-profile refresh", async () => {
  updateSettings({ usageStatusVisible: true });
  try {
    const { calls } = await render(<UsageStatus onOpen={() => undefined} />);
    const popup = document.querySelector("aside");
    expect(popup).not.toBeNull();
    expect(buttons(popup ?? document, "Refresh usage")).toHaveLength(1);
    const before = calls.length;
    await click(popup ?? document, "Refresh usage");
    expect(calls.length).toBe(before + 1);
  } finally {
    updateSettings({ usageStatusVisible: false });
  }
});

test("auto-switch toggle reflects and updates the saved setting", async () => {
  const state = { autoSwitch: false };
  const { container, calls } = await render(<ProviderProfiles providers={[provider]} onAdd={() => undefined} />, state);
  const toggle = container.querySelector("button[role=switch]");
  expect(toggle?.getAttribute("aria-label")).toBe("Auto-switch account");
  expect(toggle?.getAttribute("aria-checked")).toBe("false");
  expect(container.textContent).toContain("Switch to another account of the same provider when usage runs out");
  expect(container.textContent).toContain("Excludes Claude Code.");
  await act(async () => (toggle as HTMLElement).click());
  await settle();
  const put = calls.find((call) => call.method === "PUT");
  expect(put?.path).toBe("/api/provider-profiles/settings");
  expect(put?.body).toEqual({ autoSwitch: true });
  expect(container.querySelector("button[role=switch]")?.getAttribute("aria-checked")).toBe("true");
});

test("auto-switch starts on when the daemon reports it enabled", async () => {
  const { container } = await render(<ProviderProfiles providers={[provider]} onAdd={() => undefined} />, { autoSwitch: true });
  expect(container.querySelector("button[role=switch]")?.getAttribute("aria-checked")).toBe("true");
});
