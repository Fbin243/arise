import { afterAll, afterEach, expect, test } from "bun:test";
import { createApiClient } from "@arise/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Window } from "happy-dom";
import { act, createElement as h, type ReactNode } from "react";
import { setHttpClient } from "./api";
import { DaemonVersionButton } from "./components/upgrade/DaemonVersionButton";
import { UpgradeBanner } from "./components/upgrade/UpgradeBanner";
import type { UpgradeVersions } from "./upgrade-api";
import { identityFixture, reviewFixture } from "./upgrade-fixtures";
import { useUpgradeActions } from "./use-upgrade-actions";

const browser = new Window({ url: "http://upgrade.test" });
const original = new Map<string, PropertyDescriptor | undefined>();
for (const [name, value] of Object.entries({
  window: browser, document: browser.document, localStorage: browser.localStorage, Node: browser.Node,
  Element: browser.Element, HTMLElement: browser.HTMLElement, MutationObserver: browser.MutationObserver,
  Event: browser.Event, KeyboardEvent: browser.KeyboardEvent, MouseEvent: browser.MouseEvent,
  IS_REACT_ACT_ENVIRONMENT: true,
})) {
  original.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
}
const { createRoot } = await import("react-dom/client");
let cleanup = () => {};
afterEach(async () => {
  await act(async () => cleanup());
  browser.localStorage.clear();
});
afterAll(async () => {
  for (const [name, descriptor] of original) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
  await browser.happyDOM.close();
});

async function mount(node: ReactNode, transport: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  setHttpClient(createApiClient("http://upgrade.test", async (input, init) => transport(String(input), init)));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  cleanup = () => { root.unmount(); client.clear(); container.remove(); };
  await act(async () => root.render(h(QueryClientProvider, { client }, node)));
  await tick();
  return { container, client };
}

async function tick() {
  await act(async () => { await Bun.sleep(25); });
}

function required<T>(value: T | null | undefined): T {
  if (value == null) throw new Error("Missing fixture element");
  return value;
}

function findButton(container: ParentNode, label: string) {
  return [...container.querySelectorAll("button")].find((item) => item.textContent === label);
}

async function click(container: ParentNode, label: string, twice = false) {
  const element = required(findButton(container, label));
  await act(async () => { element.click(); if (twice) element.click(); });
  await tick();
}

function Surface() {
  const actions = useUpgradeActions();
  return [h(UpgradeBanner, { actions, key: "banner" }), h(DaemonVersionButton, { actions, key: "button" })];
}

type Entry = UpgradeVersions["versions"][number];
const newer: Entry = { version: "1.2.0", channel: "stable", relation: "newer", available: true, reason: null, notesUrl: "https://example.test/notes" };
const older: Entry = { ...newer, version: "1.0.0", relation: "older" };
const rc: Entry = { ...newer, version: "1.3.0-rc.1", channel: "prerelease" };

function defaultResponse(url: string) {
  switch (new URL(url).pathname) {
    case "/api/version": return Response.json(identityFixture());
    case "/api/upgrade/preferences": return Response.json({ automaticChecks: false });
    case "/api/upgrade/versions": return Response.json({
      status: "fresh", reason: null, checkedAt: Date.now(),
      versions: url.includes("channel=prerelease") ? [rc, newer, older] : [newer, older],
    });
    case "/api/health/doctor": return Response.json({ checks: [] });
    case "/api/health": return Response.json({ ok: true });
    default: return Response.json([]);
  }
}

test("desktop installations never submit a daemon inspection even when canApply is advertised", async () => {
  const requests: string[] = [];
  const identity = identityFixture();
  identity.installation = { ...identity.installation, kind: "desktop-sidecar", canApply: true };
  const { container } = await mount(h(Surface), (url) => {
    requests.push(url);
    return url.endsWith("/version") ? Response.json(identity) : defaultResponse(url);
  });
  await click(container, "v1.1.0");
  expect(container.textContent).toContain("Desktop updater unavailable");
  expect(container.textContent).toContain("manual installation");
  expect(container.textContent).not.toContain("Only this daemon installation is affected");
  expect(findButton(container, "Upgrade")).toBeUndefined();
  expect(requests.some((url) => url.includes("/inspect") || url.includes("/apply"))).toBe(false);
});

function changedIdentity(identity: ReturnType<typeof identityFixture>, change: string): ReturnType<typeof identityFixture> {
  return {
    ...identity,
    bootId: change === "restarted" ? "replacement-boot" : identity.bootId,
    buildId: change === "build" ? "replacement-build" : identity.buildId,
    installation: {
      ...identity.installation,
      destination: change === "destination" ? "/different/arise" : identity.installation.destination,
      kind: change === "desktop-kind" ? "desktop-sidecar" : identity.installation.kind,
      applyMechanism: change === "desktop-mechanism" ? "desktop" : identity.installation.applyMechanism,
      canApply: change !== "manual",
    },
  };
}

test.each(["review", "recovery"].flatMap((stage) =>
  ["desktop-kind", "desktop-mechanism", "manual", "restarted", "build", "destination"].map((change) => [stage, change]),
))("a retained standalone %s cannot be submitted after ownership change %s", async (stage, change) => {
  let identity = identityFixture();
  let applications = 0;
  const { container, client } = await mount(h(Surface), (url) => {
    if (url.endsWith("/version")) return Response.json(identity);
    if (url.endsWith("/inspect")) return Response.json(reviewFixture());
    if (url.endsWith("/apply")) {
      applications += 1;
      throw new Error("Response lost");
    }
    return defaultResponse(url);
  });
  await click(container, "v1.1.0");
  await click(container, "Upgrade");
  if (stage === "recovery") await click(container, "Confirm upgrade");
  const before = applications;
  identity = changedIdentity(identity, change);
  await act(async () => { await client.refetchQueries({ queryKey: ["version"] }); });
  await tick();
  const label = stage === "recovery" ? "Recover submitted upgrade" : "Confirm upgrade";
  const target = findButton(container, label);
  if (target) await act(async () => { target.click(); });
  await tick();
  expect(applications).toBe(before);
  expect(container.textContent).toContain("This review belongs to a different daemon or installation");
  if (stage === "recovery") expect(container.textContent).toContain("Apply response unknown");
});

test("an inspection finishing after desktop attachment cannot authorize standalone apply", async () => {
  let identity = identityFixture();
  let applications = 0;
  const inspection = Promise.withResolvers<Response>();
  const { container, client } = await mount(h(Surface), (url) => {
    if (url.endsWith("/version")) return Response.json(identity);
    if (url.endsWith("/inspect")) return inspection.promise;
    if (url.endsWith("/apply")) applications += 1;
    return defaultResponse(url);
  });
  await click(container, "v1.1.0");
  await click(container, "Upgrade");
  identity = { ...identity, installation: { ...identity.installation, applyMechanism: "desktop" } };
  await act(async () => { await client.refetchQueries({ queryKey: ["version"] }); });
  await act(async () => { inspection.resolve(Response.json(reviewFixture())); });
  await tick();
  const target = findButton(container, "Confirm upgrade");
  if (target) await act(async () => { target.click(); });
  await tick();
  expect(applications).toBe(0);
  expect(container.textContent).toContain("This review belongs to a different daemon or installation");
});
