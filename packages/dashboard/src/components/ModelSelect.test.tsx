import { afterAll, afterEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act, useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createApiClient } from "@arise/client";
import { setHttpClient, type Model } from "../api";
import { useProviderConnection } from "../use-provider-connection";
import { ModelSelect } from "./ModelSelect";

const window = new Window({ url: "http://model.test" });
const original = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  window, document: window.document, navigator: window.navigator, Event: window.Event,
  Element: window.Element, HTMLElement: window.HTMLElement, Node: window.Node, IS_REACT_ACT_ENVIRONMENT: true,
})) {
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

function Picker({ initial, login }: { initial: string; login: "key" | "oauth" }) {
  const [value, setValue] = useState<string | undefined>(initial);
  const connection = useProviderConnection({ id: "claude-agent", name: "Claude", connected: false, methods: [] });
  return <>
    <ModelSelect label="Model" value={value} onChange={(next) => { if (typeof next === "string" || next === undefined) setValue(next); }} />
    <output data-inherited={value === undefined}>{value}</output>
    <button type="button" aria-label="Connect provider" onClick={() => connection.begin({ kind: login, methodId: "browser", key: "fixture" })}>Connect</button>
  </>;
}

async function render(initial: string, handler: (path: string) => unknown, login: "key" | "oauth" = "key") {
  document.documentElement.setAttribute("data-motion", "reduce");
  setHttpClient(createApiClient("http://model.test", async (input) => {
    const result = await handler(new URL(String(input)).pathname);
    return result instanceof Response ? result : Response.json(result);
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  cleanup = () => { root.unmount(); client.clear(); container.remove(); };
  await act(async () => root.render(<QueryClientProvider client={client}><Picker initial={initial} login={login} /></QueryClientProvider>));
  await settle();
  return container;
}

async function settle() { await act(async () => { await Bun.sleep(30); }); }
async function click(container: ParentNode, selector: string) {
  const button = container.querySelector<HTMLButtonElement>(selector);
  if (!button) throw new Error(`Missing button: ${selector}`);
  await act(async () => button.click());
}
async function choose(container: ParentNode, label: string, text: string) {
  await click(container, `[role="combobox"][aria-label="${label}"]`);
  const option = [...container.querySelectorAll<HTMLElement>('[role="option"]')].find((item) => item.querySelector("span:last-child")?.textContent === text);
  if (!option) throw new Error(`Missing option: ${text}`);
  await act(async () => option.click());
}

const sonnet: Model = { ref: "claude-agent/sonnet", provider: "claude-agent", name: "Sonnet", variants: ["low", "medium", "high"] };
const plain: Model = { ref: "p/plain", provider: "p", name: "Plain", variants: [] };

test("selects model and runtime variants separately and persists the combined reference", async () => {
  const container = await render("claude-agent/sonnet#medium", () => ({ available: [sonnet, plain], errors: [] }));
  expect(container.querySelector('[aria-label="Model"]')?.textContent).toContain("Sonnet");
  expect(container.querySelector('[aria-label="Model variant"]')?.textContent).toContain("medium");
  await choose(container, "Model variant", "high");
  expect(container.querySelector("output")?.textContent).toBe("claude-agent/sonnet#high");
  await choose(container, "Model variant", "Default variant");
  expect(container.querySelector("output")?.textContent).toBe("claude-agent/sonnet");
  await choose(container, "Model variant", "medium");
  await choose(container, "Model", "Plain");
  expect(container.querySelector("output")?.textContent).toBe("p/plain");
  expect(container.querySelector<HTMLButtonElement>('[aria-label="Model variant"]')?.disabled).toBe(true);
  await choose(container, "Model", "Inherit default model");
  expect(container.querySelector("output")?.textContent).toBe("");
  expect(container.querySelector("output")?.getAttribute("data-inherited")).toBe("true");
});

test("saved unavailable values survive partial errors and can recover by refreshing", async () => {
  let recovered = false;
  const container = await render("claude-agent/sonnet#medium", () => ({
    available: recovered ? [sonnet, plain] : [plain],
    errors: recovered ? [] : [{ provider: "claude-agent", message: "Sign in again" }],
  }));
  expect(container.textContent).toContain("Sign in again");
  expect(container.textContent).toContain("This model is unavailable");
  expect(container.querySelector("output")?.textContent).toBe("claude-agent/sonnet#medium");
  await choose(container, "Model variant", "Default variant");
  expect(container.querySelector("output")?.textContent).toBe("claude-agent/sonnet");
  recovered = true;
  await click(container, 'button[aria-label="Refresh models"]');
  await settle();
  expect(container.textContent).not.toContain("unavailable");
  await choose(container, "Model variant", "medium");
  expect(container.querySelector("output")?.textContent).toBe("claude-agent/sonnet#medium");
});

for (const login of ["key", "oauth"] as const) {
  test(`${login} provider sign-in automatically adds models and variants without losing the draft`, async () => {
    let connected = false;
    let reads = 0;
    const container = await render("p/plain", (path) => {
      if (path === "/api/models") {
        reads++;
        return { available: connected ? [plain, sonnet] : [plain], errors: [] };
      }
      connected = true;
      if (path.includes("/connection/")) return { status: "complete" };
      return { attempt: login === "key" ? null : { kind: "oauth", attemptId: "login", instructions: "Complete sign-in" } };
    }, login);
    await click(container, 'button[aria-label="Connect provider"]');
    await settle();
    await settle();
    expect(reads).toBeGreaterThan(1);
    expect(container.querySelector("output")?.textContent).toBe("p/plain");
    await choose(container, "Model", "Sonnet · claude-agent");
    await choose(container, "Model variant", "medium");
    expect(container.querySelector("output")?.textContent).toBe("claude-agent/sonnet#medium");
  });
}
