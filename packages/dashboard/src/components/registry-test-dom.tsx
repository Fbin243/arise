import { afterAll, afterEach } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Window } from "happy-dom";
import { act, type ReactNode } from "react";

export async function registryTestDom() {
  const window = new Window({ url: "http://registry.test" });
  const original = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries({
    window, document: window.document, navigator: window.navigator, Event: window.Event,
    Element: window.Element, HTMLElement: window.HTMLElement, HTMLInputElement: window.HTMLInputElement,
    Node: window.Node, ResizeObserver: window.ResizeObserver, getComputedStyle: window.getComputedStyle.bind(window),
    IS_REACT_ACT_ENVIRONMENT: true,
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

  async function mount(children: ReactNode) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    cleanup = () => { root.unmount(); client.clear(); container.remove(); };
    await act(async () => root.render(<QueryClientProvider client={client}>{children}</QueryClientProvider>));
    await act(async () => { await Bun.sleep(20); });
    return { container, client };
  }

  async function render(children: ReactNode) {
    return (await mount(children)).container;
  }

  return { window, mount, render };
}
