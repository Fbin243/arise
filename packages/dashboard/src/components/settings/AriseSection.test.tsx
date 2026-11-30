import { afterAll, afterEach, expect, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createApiClient } from "@arise/client";
import { Window } from "happy-dom";
import { act, type ReactNode } from "react";
import { setHttpClient } from "../../api";
import { VersionBadge } from "../VersionBadge";
import { AriseSection } from "./AriseSection";

const window = new Window({ url: "http://version.test/#/settings" });
const original = new Map<string, PropertyDescriptor | undefined>();
for (const [key, value] of Object.entries({
  window, document: window.document, Node: window.Node, Element: window.Element, HTMLElement: window.HTMLElement,
  HTMLInputElement: window.HTMLInputElement, HTMLButtonElement: window.HTMLButtonElement, MutationObserver: window.MutationObserver,
  Event: window.Event, KeyboardEvent: window.KeyboardEvent, getComputedStyle: window.getComputedStyle.bind(window), IS_REACT_ACT_ENVIRONMENT: true,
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

const identity = {
  productVersion: "1.4.2", apiVersion: 1, configVersion: 1, schemaIndex: 12, buildId: "abcd", assetsHash: "h", bootId: "b",
  upgradeProtocolVersion: 1,
  installation: { kind: "source", canApply: false, reason: "source-checkout", destination: null, manual: null },
};

function serve(handler: (path: string) => Response | Promise<Response>) {
  setHttpClient(createApiClient("http://version.test", async (request) => handler(new URL(String(request)).pathname)));
}

async function render(node: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  cleanup = () => { root.unmount(); client.clear(); container.remove(); };
  await act(async () => root.render(<QueryClientProvider client={client}>{node}</QueryClientProvider>));
  await act(async () => { await Bun.sleep(40); });
  return { container, client };
}

test("the current daemon version shows in Settings and the badge from one shared query", async () => {
  let calls = 0;
  serve((path) => {
    if (path === "/api/version") {
      calls += 1;
      return Response.json(identity);
    }
    return Response.json({}, { status: 503 });
  });
  const { container } = await render(<><AriseSection /><VersionBadge /></>);
  expect(container.querySelector("[data-testid=settings-version]")?.textContent).toBe("v1.4.2");
  expect(container.querySelector("[data-testid=arise-version]")?.textContent).toBe("v1.4.2");
  expect(container.textContent).toContain("schema 12");
  expect(calls).toBe(1);
});

test("without any release or network data the version is still current", async () => {
  serve((path) => (path === "/api/version" ? Response.json(identity) : Response.json({ error: "offline" }, { status: 503 })));
  const { container } = await render(<AriseSection />);
  expect(container.textContent).toContain("v1.4.2");
  expect(container.textContent).not.toContain("unavailable");
});

test("never having reached the daemon says unavailable instead of inventing a version", async () => {
  serve(() => Response.json({ error: "down" }, { status: 503 }));
  const { container } = await render(<><AriseSection /><VersionBadge /></>);
  expect(container.querySelector("[data-testid=settings-version]")?.textContent).toBe("Version unavailable");
  expect(container.querySelector("[data-testid=arise-version]")?.textContent).toBe("Version unavailable");
});

test("a lost connection keeps the last known version labelled as disconnected", async () => {
  let up = true;
  serve((path) => (up && path === "/api/version" ? Response.json(identity) : Response.json({ error: "down" }, { status: 503 })));
  const { container, client } = await render(<VersionBadge />);
  expect(container.textContent).toBe("v1.4.2");
  up = false;
  await act(async () => { await client.refetchQueries({ queryKey: ["version"] }); await Bun.sleep(20); });
  expect(container.textContent).toBe("v1.4.2 (disconnected)");
});
