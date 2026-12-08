import { afterAll, afterEach, expect, test, mock, spyOn } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SessionGate } from "./SessionGate";
import { desktopSession } from "../desktop-session";
import { ApiError } from "@arise/client";
import { api } from "../api";

const window = new Window({ url: "http://127.0.0.1:7777/" });
const previous = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({ window, document: window.document, HTMLElement: window.HTMLElement, Event: window.Event, IS_REACT_ACT_ENVIRONMENT: true })) {
  previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
}
const { createRoot } = await import("react-dom/client");
const container = document.createElement("div");
document.body.append(container);
let cleanup = () => undefined;
afterEach(async () => {
  await act(async () => cleanup());
  Reflect.deleteProperty(window, "__ARISE_SESSION__");
});
afterAll(async () => {
  for (const [key, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, key, descriptor);
    else Reflect.deleteProperty(globalThis, key);
  }
  await window.happyDOM.close();
});

async function render(status = 401) {
  const health = spyOn(api, "health").mockRejectedValue(new ApiError("session expired", status));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  client.setQueryDefaults(["health"], { retryOnMount: false });
  const query = client.getQueryCache().build(client, { queryKey: ["health"] });
  query.setState({ error: new ApiError("session expired", status), status: "error", fetchStatus: "idle" });
  const root = createRoot(container);
  cleanup = () => { root.unmount(); client.clear(); health.mockRestore(); };
  await act(async () => root.render(<QueryClientProvider client={client}><SessionGate><p>Dashboard</p></SessionGate></QueryClientProvider>));
}

test("expired desktop sessions invoke native sign-in instead of refetching the cookie", async () => {
  let finish: (() => void) | undefined;
  const pending = new Promise<void>((resolve) => { finish = resolve; });
  const reconnect = mock(() => pending);
  Reflect.set(window, "__ARISE_SESSION__", { reconnect });
  await render();
  expect(container.textContent).toContain("Sign in again");
  expect(container.textContent).not.toContain("This browser");
  const button = container.querySelector("button");
  if (!button) throw new Error("sign-in button missing");
  await act(async () => button.click());
  expect(reconnect).toHaveBeenCalledTimes(1);
  expect(button.disabled).toBe(true);
  expect(container.textContent).toContain("Signing in");
  await act(async () => finish?.());
  expect(button.disabled).toBe(false);
});

test("native failure stays in the window and permits another attempt", async () => {
  const reconnect = mock(() => Promise.reject(new Error("private token must not be shown")));
  Reflect.set(window, "__ARISE_SESSION__", { reconnect });
  await render(403);
  await act(async () => container.querySelector("button")?.click());
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("Could not sign in");
  expect(container.textContent).not.toContain("private token");
  expect(container.querySelector("button")?.disabled).toBe(false);
});

test("browser sessions retain CLI guidance and do not claim native recovery", async () => {
  await render();
  expect(container.textContent).toContain("This browser needs");
  expect(container.textContent).toContain("arise dashboard");
  expect(container.textContent).toContain("Check connection again");
  expect(container.textContent).not.toContain("Sign in again");
});

test("malformed or absent native session bridges are ignored", () => {
  for (const value of [null, {}, { reconnect: true }]) {
    Reflect.set(window, "__ARISE_SESSION__", value);
    expect(desktopSession()).toBeNull();
  }
});
