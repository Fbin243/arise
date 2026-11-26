import { afterAll, afterEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createApiClient } from "@arise/client";
import { AccountsPanel } from "../AccountsPanel";
import { setHttpClient, type ProviderProfile, type Provider } from "../api";
import { ProviderProfiles } from "./ProviderProfiles";
import { IconButton } from "./IconButton";
import { ActionButton } from "./ActionButton";
import { DoctorChecks } from "./DoctorChecks";
import { RestartButton } from "./RestartButton";
import { renderToStaticMarkup } from "react-dom/server";

const window = new Window({ url: "http://profile.test" });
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
const profile: ProviderProfile = { id: "old", provider: "openai", label: "Work", active: true, needsAuth: false, method: "oauth",
  usage: { status: "unavailable", windows: [], checkedAt: 1 } };

async function render(node: ReactNode, handler: (path: string, init?: RequestInit) => unknown) {
  document.documentElement.setAttribute("data-motion", "reduce");
  const calls: { path: string; method: string; body: unknown }[] = [];
  setHttpClient(createApiClient("http://profile.test", async (url, init) => {
    const path = new URL(String(url)).pathname;
    calls.push({ path, method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null });
    const result = await handler(path, init);
    return result instanceof Response ? result : Response.json(result);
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
async function click(container: ParentNode, label: string) {
  const button = [...container.querySelectorAll("button")].find((item) => item.getAttribute("aria-label") === label || item.textContent?.trim() === label);
  if (!button) throw new Error(`Button not found: ${label}`);
  await act(async () => button.click());
  await settle();
}

test("profile rows are inline-editable and deletion requires explicit confirmation", async () => {
  let saved = [profile];
  const added: (string | undefined)[] = [];
  const { container, calls } = await render(<ProviderProfiles providers={[provider]} onAdd={(id) => added.push(id)} />, (_path, init) => {
    if (init?.method === "DELETE") { saved = []; return { ok: true }; }
    return saved;
  });
  expect(container.querySelector("form")).toBeNull();
  expect(container.querySelector("input[type=checkbox]")).toBeNull();
  const details = container.querySelector("details");
  expect(details?.open).toBe(true);
  await act(async () => details?.querySelector("summary")?.click());
  expect(details?.open).toBe(false);
  expect(details?.querySelector('[aria-label="Add OpenAI profile"]')).toBeNull();
  await click(container, "Add OpenAI profile");
  expect(added).toEqual(["openai"]);
  expect(details?.open).toBe(false);
  await act(async () => details?.querySelector("summary")?.click());
  expect(container.querySelector("input")?.value).toBe("Work");
  await click(container, "Delete Work");
  expect(calls.some((call) => call.method === "DELETE")).toBe(false);
  expect(document.querySelector('dialog button[type="submit"] .lucide-trash-2')).not.toBeNull();
  await click(document.querySelector("dialog") ?? document, "Cancel");
  expect(calls.some((call) => call.method === "DELETE")).toBe(false);
  await click(container, "Delete Work");
  await click(document.querySelector("dialog") ?? document, "Delete profile");
  expect(calls.find((call) => call.method === "DELETE")?.path).toBe("/api/providers/openai/profiles/old");
  expect(container.textContent).toContain("No saved profiles");
});

test("reauthentication targets the saved profile and failed attempts keep it available", async () => {
  let status = "pending";
  const { container, calls } = await render(<AccountsPanel onClose={() => undefined} />, (path, init) => {
    if (path.endsWith("/providers")) return [provider];
    if (path.endsWith("provider-profiles")) return [profile];
    if (path.endsWith("/connect")) return { attempt: { kind: "oauth", attemptId: "attempt", instructions: "Sign in" } };
    if (init?.method === "DELETE") return { ok: true };
    return { status };
  });
  await click(container, "Sign in again to Work");
  expect(container.textContent).toContain("Replace authentication for Work");
  await click(container, "Connect with Browser");
  expect(calls.find((call) => call.path.endsWith("/connect"))?.body).toMatchObject({ methodId: "web", replaceProfile: "old", label: "Work" });
  expect(container.querySelector("article")).toBeNull();
  status = "failed";
  await click(container, "Check status");
  expect(container.textContent).toContain("Sign-in did not complete");
  await click(container, "Cancel sign-in");
  await click(container, "All providers");
  expect(container.textContent).toContain("Work");
  expect(calls.some((call) => call.method === "DELETE" && call.path.includes("/profiles/"))).toBe(false);
});

test("manual Claude selection explains new-session scope without changing the accessible action label", async () => {
  const native = { ...profile, provider: "claude-agent", method: "external" as const, active: false };
  const nativeProvider = { ...provider, id: "claude-agent", name: "Claude Code" };
  const { container, calls } = await render(<ProviderProfiles providers={[nativeProvider]} onAdd={() => undefined} />, (path) =>
    path.endsWith("/settings") ? { autoSwitch: true } : [native]);
  const use = container.querySelector('button[aria-label="Use Work"]');
  expect(use?.getAttribute("title")).toBe("Use Work for new sessions only");
  expect(use?.getAttribute("aria-label")).toBe("Use Work");
  await click(container, "Use Work");
  expect(calls.some((call) => call.path === "/api/providers/claude-agent/profiles/old/activate")).toBe(true);
});

test("all icon-only actions share one accessible fixed-size component", () => {
  const direct = renderToStaticMarkup(<IconButton icon="gauge" label="Show usage" />);
  const action = renderToStaticMarkup(<ActionButton icon="edit" label="Edit profile" />);
  for (const markup of [direct, action]) {
    expect(markup).toContain("icon-action");
    expect(markup).toContain("aria-label=");
    expect(markup).not.toContain("border-edge");
    expect(markup).toContain("sr-only");
  }
});

test("server restart uses a rotation icon in both the header and warning confirmation, never a trash icon", async () => {
  const { container, calls } = await render(<RestartButton />, () => ({ ok: true }));
  expect(container.querySelector("button svg")?.classList.contains("lucide-rotate-ccw")).toBe(true);
  await click(container, "Restart");
  const dialog = document.querySelector("dialog");
  expect(dialog?.getAttribute("aria-label")).toBe("Restart the arise server?");
  const confirm = dialog?.querySelector('button[type="submit"]');
  expect(confirm?.textContent).toBe("Restart");
  expect(confirm?.querySelector("svg")?.classList.contains("lucide-rotate-ccw")).toBe(true);
  expect(dialog?.querySelector(".lucide-trash-2")).toBeNull();
  expect(confirm?.className).toContain("text-bad");
  await click(dialog ?? document, "Cancel");
  expect(document.querySelector("dialog")).toBeNull();
  expect(calls).toHaveLength(0);
});

test("doctor shows every check in source order without icons, cards, dividers or collapsed groups", () => {
  const markup = renderToStaticMarkup(<DoctorChecks doctor={{ at: 1, status: "warn", checks: [
    { id: "registry", label: "Registry", status: "warn", detail: "2 problems:\nFirst problem\nSecond problem" },
    { id: "daemon", label: "Daemon", status: "ok", detail: "Healthy" },
    { id: "disk", label: "Disk", status: "fail", detail: "Unavailable" },
  ] }} />);
  expect(markup).toContain("All health checks");
  expect(markup.indexOf("Registry")).toBeLessThan(markup.indexOf("Daemon"));
  expect(markup.indexOf("Daemon")).toBeLessThan(markup.indexOf("Disk"));
  expect(markup).not.toMatch(/<details|<summary|<svg|border-|bg-panel|p-3/);
  expect(markup).toContain("sm:grid-cols-[8rem_minmax(0,1fr)_auto]");
  expect(markup).toContain("text-ok");
  expect(markup).toContain("text-warn");
  expect(markup).toContain("text-bad");
  expect(markup).toContain("First problem");
  expect(markup).toContain("Second problem");
});
