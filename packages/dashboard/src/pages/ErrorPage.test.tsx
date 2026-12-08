import { afterAll, afterEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ErrorBoundary } from "../components/ErrorBoundary";
import { PageLayout, PageTitle } from "../components/Page";
import { ErrorPage, type ErrorKind } from "./ErrorPage";
import { RoutesPage } from "./RoutesPage";

const window = new Window({ url: "http://error.test" });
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

test("branded error pages expose recovery and collapse bounded, escaped diagnostics", () => {
  for (const kind of ["render", "connection", "not-found"] satisfies ErrorKind[]) {
    const html = renderToStaticMarkup(<ErrorPage kind={kind} message={'<script>alert("bad")</script>\nnetwork unavailable'} />);
    expect(html).toContain('aria-label="Arise error"');
    expect(html).toContain("/mark.svg");
    expect(html).toContain('href="#/quests"');
    expect(html).toContain("Technical details");
    expect(html).toContain("max-h-64");
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<details open");
    expect(html.includes("Reload dashboard")).toBe(kind !== "not-found");
  }
  expect(renderToStaticMarkup(<ErrorPage kind="not-found" />)).toContain("404");
  const alert = renderToStaticMarkup(<ErrorPage />);
  expect(alert).toContain("sys-alert");
  expect(alert).toContain('class="sys-scan" aria-hidden="true"');
  expect(alert).toContain("[Warning]");
  expect(alert).toContain("sys-glitch");
  expect(renderToStaticMarkup(<ErrorPage />)).not.toContain("<details");
});

test("error recovery actions remain readable, labeled and disabled during retry", async () => {
  let retries = 0;
  let homes = 0;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  cleanup = () => { root.unmount(); container.remove(); };
  const page = (busy: boolean) => <ErrorPage kind="connection" busy={busy} onRetry={() => { retries++; }} onHome={() => { homes++; }} />;
  await act(async () => root.render(page(true)));
  expect(container.querySelector("button")?.disabled).toBe(true);
  expect(container.textContent).toContain("Trying again…");
  await act(async () => root.render(page(false)));
  await act(async () => container.querySelector("button")?.click());
  await act(async () => container.querySelector("a")?.click());
  expect(retries).toBe(1);
  expect(homes).toBe(1);
  expect(container.querySelector("[data-icon-action]")).toBeNull();
});

test("render failures use the dedicated page and recover on retry, home and route change", async () => {
  let broken = true;
  function Content() {
    if (broken) throw new Error("A failed render");
    return <p>Recovered page</p>;
  }
  const container = document.createElement("div");
  document.body.append(container);
  const caught: unknown[] = [];
  const root = createRoot(container, { onCaughtError: (error) => { caught.push(error); } });
  cleanup = () => { root.unmount(); container.remove(); };
  const render = (key: string) => act(async () => root.render(<ErrorBoundary resetKey={key} fullPage><Content /></ErrorBoundary>));
  await render("first");
  expect(container.querySelector("main [role=alert]")?.textContent).toContain("Something went wrong");
  broken = false;
  await act(async () => container.querySelector("button")?.click());
  expect(container.textContent).toBe("Recovered page");
  broken = true;
  await render("second");
  broken = false;
  await act(async () => container.querySelector("a")?.click());
  expect(container.textContent).toBe("Recovered page");
  broken = true;
  await render("third");
  broken = false;
  await render("fourth");
  expect(container.textContent).toBe("Recovered page");
  expect(caught).toHaveLength(3);
});

test("shared page layout constrains children and keeps a single consistent heading and action area", () => {
  const html = renderToStaticMarkup(<PageLayout><PageTitle title={"A".repeat(200)} blurb="Description" actions={<button type="button">Action</button>} /><p>Content</p></PageLayout>);
  expect(html).toContain("data-page-layout");
  expect(html).toContain("data-page-title");
  expect(html).toContain("min-w-0");
  expect(html).toContain("wrap-anywhere");
  expect(html).toContain("max-sm:w-full");
  expect(html).toContain("gap-5");
});

test("non-Error render failures still show the dedicated recovery page", async () => {
  let failure: unknown = "Unexpected string failure";
  function Content(): never { throw failure; }
  const container = document.createElement("div");
  document.body.append(container);
  const caught: unknown[] = [];
  const root = createRoot(container, { onCaughtError: (error) => { caught.push(error); } });
  cleanup = () => { root.unmount(); container.remove(); };
  for (const value of ["Unexpected string failure", null, { privateDetail: "not exposed" }]) {
    failure = value;
    await act(async () => root.render(<ErrorBoundary resetKey={String(caught.length)}><Content /></ErrorBoundary>));
    expect(container.textContent).toContain("Something went wrong");
    expect(container.querySelector("button")?.textContent).toContain("Try again");
    expect(container.textContent).not.toContain("privateDetail");
  }
  expect(caught).toHaveLength(3);
});

test("route testing contains long pipeline options in a shrinkable single-column mobile form", async () => {
  const client = new QueryClient();
  const id = "long-pipeline-name".repeat(60);
  client.setQueryData(["routes", null], { routes: [], pipelines: [id], channels: [{ id, pipeline: id }] });
  const html = renderToStaticMarkup(<QueryClientProvider client={client}><RoutesPage /></QueryClientProvider>);
  const container = document.createElement("div");
  container.innerHTML = html;
  const select = container.querySelector('[role="combobox"][aria-label="Pipeline (skips routing)"]');
  expect(select?.className).toContain("w-full");
  expect(select?.closest(".grid")?.className).toContain("grid-cols-1");
  expect(select?.closest("label")?.className).toContain("min-w-0");
  expect(container.querySelector("section")?.className).toContain("min-w-0");
  expect(container.textContent).toContain(id);
  const css = await Bun.file(new URL("../styles.css", import.meta.url)).text();
  expect(css).toContain("[data-page-layout] {\n  overflow-wrap: anywhere;");
  client.clear();
});
