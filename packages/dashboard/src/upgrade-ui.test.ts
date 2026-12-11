import { afterAll, afterEach, expect, test } from "bun:test";
import { createApiClient } from "@arise/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Window } from "happy-dom";
import { act, createElement as h, type ReactNode } from "react";
import { setHttpClient } from "./api";
import { RuntimeBanner } from "./components/RuntimeBanner";
import { SessionGate } from "./components/SessionGate";
import { DaemonVersionButton } from "./components/upgrade/DaemonVersionButton";
import { UpgradeBanner } from "./components/upgrade/UpgradeBanner";
import { ProgressHistory } from "./components/upgrade/UpgradeProgress";
import { UpgradeReview } from "./components/upgrade/UpgradeReview";
import { SettingsPage } from "./pages/Settings";
import { Shell } from "./Shell";
import type { UpgradeVersions } from "./upgrade-api";
import { identityFixture, operationFixture, reviewFixture } from "./upgrade-fixtures";
import { appendProgress, type ProgressRecord } from "./upgrade-model";
import { forgetOperation, operationId, saveOperation } from "./upgrade-storage";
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

async function waitForUi(ready: () => boolean, label: string) {
  const deadline = Date.now() + 2000;
  while (!ready()) {
    if (Date.now() >= deadline) throw new Error(`Timed out waiting for ${label}`);
    await act(async () => { await Bun.sleep(10); });
  }
}

function required<T>(value: T | null | undefined): T {
  if (value == null) throw new Error("Missing fixture element");
  return value;
}

function findButton(container: ParentNode, label: string) {
  return [...container.querySelectorAll("button")].find((item) => item.textContent === label);
}

async function waitForVersion(container: ParentNode, label: string) {
  const deadline = performance.now() + 5_000;
  while (performance.now() < deadline) {
    const button = findButton(container, label);
    if (button !== undefined) return button;
    await tick();
  }
  return findButton(container, label);
}

async function click(container: ParentNode, label: string, twice = false) {
  const element = required(findButton(container, label) ?? [...container.querySelectorAll("summary")].find((node) => node.textContent === label));
  await act(async () => { element.click(); if (twice) element.click(); });
  await tick();
}

function banner(container: ParentNode) {
  return container.querySelector('aside[aria-label="Arise upgrade operation"]');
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

const options = (container: ParentNode) => required(container.querySelector<HTMLButtonElement>('div[role="dialog"] [role="combobox"][aria-label="Select a release"]'));

async function releaseOption(container: ParentNode, version: string) {
  if (options(container).getAttribute("aria-expanded") !== "true") await act(async () => options(container).click());
  return [...container.querySelectorAll<HTMLElement>('[role="option"]')].find((item) => item.textContent?.includes(`${version} ·`));
}

async function choose(container: ParentNode, version: string) {
  const option = required(await releaseOption(container, version));
  await act(async () => option.click());
  await tick();
}

test("Shell has one version button, keyboard focus returns on Escape, and Settings has no upgrade controls", async () => {
  const { container } = await mount(h(Shell, { route: { tab: "settings", id: null }, children: h(SettingsPage) }), defaultResponse);
  const header = required(container.querySelector("header[data-page-header]"));
  const trigger = required(header.querySelector<HTMLButtonElement>("[data-testid=arise-version]"));
  expect(container.querySelectorAll("[data-testid=arise-version]")).toHaveLength(1);
  expect(trigger.tagName).toBe("BUTTON");
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  expect(container.querySelector("#main")?.textContent).not.toMatch(/Daemon version|Check for updates|Upgrade/);
  await click(header, "v1.1.0");
  const dialog = required(container.querySelector('[role="dialog"]'));
  expect(trigger.getAttribute("aria-controls")).toBe(dialog.id);
  expect(document.activeElement?.textContent).toBe("Arise updates");
  await click(dialog, "Installation details");
  expect(dialog.textContent).toContain("/fixture/arise");
  expect(dialog.textContent).toContain("Automatically check for updates");
  expect(dialog.textContent).toContain("always requires confirmation");
  expect(dialog.textContent).toContain("Include prereleases");
  expect(dialog.textContent).not.toContain(rc.version);
  const notes = dialog.querySelector('a[href="https://example.test/notes"]');
  expect(notes?.getAttribute("target")).toBe("_blank");
  expect(notes?.getAttribute("rel")).toBe("noopener noreferrer");
  await act(async () => {
    document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  expect(container.querySelector('[role="dialog"]')).toBeNull();
  expect(document.activeElement).toBe(trigger);
  expect(banner(container)).toBeNull();
});

test("runtime setup notice exposes its documentation as an external link", async () => {
  const { container } = await mount(h(RuntimeBanner), () => Response.json({
    checks: [{ id: "runtime", label: "Runtime", status: "warn", detail: "OpenCode runtime unavailable" }],
  }));
  const anchor = container.querySelector('[role="status"] a');
  expect(anchor?.getAttribute("href")).toContain("/docs/setup.md#opencode-runtime");
  expect(anchor?.getAttribute("target")).toBe("_blank");
  expect(anchor?.getAttribute("rel")).toBe("noopener noreferrer");
});

test("unsupported installations explain manual steps and never expose inspection or apply", async () => {
  const requests: string[] = [];
  const identity = identityFixture();
  identity.installation = {
    kind: "desktop-sidecar", applyMechanism: "desktop", canApply: false, reason: "Managed by desktop", destination: "/fixture/app",
    manual: { title: "Update the desktop app", steps: ["Quit Arise", "Replace official app package"], doc: "docs/desktop.md" },
  };
  const { container } = await mount(h(Surface), (url) => {
    requests.push(url);
    return url.endsWith("/version") ? Response.json(identity) : defaultResponse(url);
  });
  await click(container, "v1.1.0");
  expect(container.textContent).toContain("Update the desktop app");
  expect(container.textContent).toContain("Quit Arise");
  expect(findButton(container, "Upgrade")).toBeUndefined();
  expect(container.querySelector("select")).toBeNull();
  await click(container, "Check for updates");
  expect(requests.some((url) => url.includes("refresh=true"))).toBe(true);
  expect(requests.some((url) => url.includes("/apply") || url.includes("/inspect"))).toBe(false);
});

test("exact stable and opted-in prerelease selections review only, including an older target", async () => {
  const inspected: unknown[] = [];
  let applied = 0;
  const { container } = await mount(h(Surface), (url, init) => {
    if (url.endsWith("/inspect")) {
      const json = JSON.parse(String(init?.body));
      inspected.push(json);
      const fixture = reviewFixture();
      return Response.json({ ...fixture, channel: json.channel, target: { ...fixture.target, version: json.target },
        warnings: json.target === older.version ? [{ code: "downgrade", message: "Installs an older daemon" }] : [] });
    }
    if (url.endsWith("/apply")) applied += 1;
    return defaultResponse(url);
  });
  await click(container, "v1.1.0");
  await choose(container, older.version);
  expect(container.textContent).toContain("Installs an older daemon");
  expect(findButton(container, "Confirm upgrade")?.disabled).toBe(false);
  await click(container, "Upgrade");
  expect(container.textContent).not.toContain("Installs an older daemon");
  const checks = container.querySelectorAll("input[type=checkbox]");
  await act(async () => required(checks[1]).dispatchEvent(new MouseEvent("click", { bubbles: true })));
  await tick();
  await choose(container, rc.version);
  expect(inspected).toEqual([
    { target: older.version, channel: "stable" }, { target: newer.version, channel: "stable", newerOnly: true }, { target: rc.version, channel: "prerelease" },
  ]);
  expect(applied).toBe(0);
  expect(banner(container)).toBeNull();
});

test.each([
  { status: "fresh", versions: [older, { ...newer, available: false }], reason: null },
  { status: "stale", versions: [newer], reason: { message: "Offline" } },
  { status: "unavailable", versions: [], reason: { message: "Offline" } },
  { status: "fresh", versions: [], reason: null },
])("never offers Upgrade for older, unavailable, stale or empty data: %j", async (view) => {
  const { container } = await mount(h(Surface), (url) =>
    url.includes("/upgrade/versions") ? Response.json({ ...view, checkedAt: null }) : defaultResponse(url));
  await click(container, "v1.1.0");
  expect(findButton(container, "Upgrade")).toBeUndefined();
  expect(banner(container)).toBeNull();
  if (view.status !== "fresh") expect(container.textContent).toContain("Offline");
});

test("automatic checks default off, a failed save stays off, and a successful save starts checking without reopening", async () => {
  let stored = false;
  let writes = 0;
  let reads = 0;
  const { container, client } = await mount(h(Surface), (url, init) => {
    if (url.endsWith("/preferences")) {
      if (init?.method === "PUT") {
        writes += 1;
        if (writes === 1) return Response.json({ error: "Could not save preference" }, { status: 500 });
        stored = JSON.parse(String(init.body)).automaticChecks === true;
      }
      return Response.json({ automaticChecks: stored });
    }
    if (url.includes("/upgrade/versions")) reads += 1;
    return defaultResponse(url);
  });
  expect(reads).toBe(0);
  await click(container, "v1.1.0");
  const automatic = required(container.querySelector<HTMLInputElement>("input[type=checkbox]"));
  await act(async () => automatic.click());
  await tick();
  expect(automatic.checked).toBe(false);
  expect(container.textContent).toContain("Could not save preference");
  await act(async () => automatic.click());
  await tick();
  expect(automatic.checked).toBe(true);
  await click(container, "v1.1.0");
  await act(async () => { await client.invalidateQueries({ queryKey: ["upgrade-versions"] }); });
  expect(reads).toBe(2);
  expect(stored).toBe(true);
  expect(banner(container)).toBeNull();
});

test("review double click submits once, stores only operation id and refuses wrong running build after close", async () => {
  let apply = 0;
  const identity = { ...identityFixture(), buildId: "wrong-build" };
  const { container } = await mount(h(Surface), (url, init) => {
    if (url.endsWith("/version")) return Response.json(identity);
    if (url.endsWith("/inspect")) return Response.json(reviewFixture());
    if (url.endsWith("/apply")) {
      apply += 1;
      expect(JSON.parse(String(init?.body))).toMatchObject({ inspectionToken: "review-secret", confirm: "review-digest" });
      return Response.json({ ok: true, operationId: "operation-fixture", reused: false }, { status: 202 });
    }
    if (url.includes("/operations/")) return Response.json(operationFixture({ state: "committed", display: "done", outcome: "committed" }));
    return defaultResponse(url);
  });
  await click(container, "v1.1.0");
  await click(container, "Upgrade");
  expect(container.textContent).toContain("Save unsaved drafts");
  await click(container, "Backup and recovery details");
  expect(container.textContent).toContain("Whole home");
  await click(container, "Confirm upgrade", true);
  await click(container, "v1.1.0");
  expect(apply).toBe(1);
  expect(browser.localStorage.length).toBe(1);
  expect(operationId()).toBe("operation-fixture");
  await click(required(banner(container)), "Operation history");
  expect(banner(container)?.textContent).toContain("operation-fixture");
  await click(container, "Verify running build");
  expect(banner(container)?.textContent).toContain("does not match");
  expect(container.textContent).not.toContain("Reload dashboard");
});

test("10,000 observations retain 200 transitions and mount one bounded page", async () => {
  let records: ProgressRecord[] = [];
  for (let seq = 1; seq <= 10_000; seq += 1) records = appendProgress(records, { seq, text: "validating" });
  const { container } = await mount(h(ProgressHistory, { records }), () => Response.json({}));
  expect(records).toHaveLength(200);
  expect(container.querySelectorAll("ol > li").length).toBeLessThanOrEqual(100);
  expect(container.textContent).toContain("9801");
  expect(container.textContent).not.toContain("review-secret");
});

test("version preserves last-known on disconnect and authenticated content remains mounted", async () => {
  let offline = false;
  let versions = 0;
  const { container, client } = await mount(h(SessionGate, { children: h(Surface) }), (url) => {
    if (offline) throw new Error("Restarting");
    if (url.endsWith("/version")) versions += 1;
    return defaultResponse(url);
  });
  const version = await waitForVersion(container, "v1.1.0");
  expect(version).toBeDefined();
  expect(versions).toBe(1);
  offline = true;
  await act(async () => { await client.refetchQueries(); });
  expect(await waitForVersion(container, "v1.1.0 (disconnected)")).toBe(version);
});

test("the button never invents a version before a successful daemon read", async () => {
  const { container } = await mount(h(Surface), () => Response.json({ error: "unauthorized" }, { status: 401 }));
  expect(container.querySelector("[data-testid=arise-version]")?.textContent).toBe("Version unavailable");
});

test("600 pack findings stay paged and block confirmation", async () => {
  let confirmed = false;
  const blockers = Array.from({ length: 600 }, (_, index) => ({ code: `pack-${String(index)}`, message: "Requires newer runtime" }));
  const review = reviewFixture({ canApply: false, blockers, packs: { blockers: 600, warnings: 0 } });
  const { container } = await mount(h(UpgradeReview, { review, pending: false, onConfirm: () => { confirmed = true; } }), () => Response.json({}));
  expect(container.querySelectorAll("li").length).toBeLessThanOrEqual(100);
  expect(container.textContent).toContain("600 pack blockers");
  await click(container, "Confirm upgrade");
  expect(confirmed).toBe(false);
});

test("cross-tab operation discovery resumes rollback guidance and acknowledgment removes the banner", async () => {
  const methods: string[] = [];
  const { container } = await mount(h(Surface), (url, init) => {
    methods.push(init?.method ?? "GET");
    if (url.includes("/operations/")) return Response.json(operationFixture({ outcome: "rolled-back", state: "rolled-back", guidance: "Old version restored" }));
    return defaultResponse(url);
  });
  await act(async () => {
    browser.localStorage.setItem("arise.upgrade.operation", "operation-fixture");
    browser.dispatchEvent(new browser.StorageEvent("storage", { key: "arise.upgrade.operation", newValue: "operation-fixture" }));
  });
  await tick();
  expect(banner(container)?.textContent).toContain("Old version restored");
  expect(container.textContent).not.toContain("Reload dashboard");
  expect(methods.every((method) => method === "GET")).toBe(true);
  await click(container, "Acknowledge result");
  expect(operationId()).toBeNull();
  expect(banner(container)).toBeNull();
});

test("the operation banner persists while disconnected and surfaces recovery-required guidance", async () => {
  saveOperation("operation-fixture");
  let online = false;
  const { container } = await mount(h(Surface), (url) => {
    if (url.includes("/operations/")) {
      if (!online) throw new Error("Restarting");
      return Response.json(operationFixture({ outcome: "recovery-required", state: "recovery-required", guidance: "Manual recovery required" }));
    }
    return defaultResponse(url);
  });
  expect(banner(container)?.textContent).toContain("reconnecting");
  online = true;
  await click(container, "Resume monitoring");
  expect(banner(container)?.textContent).toContain("Manual recovery required");
  expect(findButton(container, "Acknowledge result")).toBeUndefined();
});

test.each([401, 403])("authentication failure %s removes cached authenticated content", async (status) => {
  let expired = false;
  const { container, client } = await mount(h(SessionGate, { children: h("span", null, "Authenticated area") }),
    () => expired ? Response.json({ error: "expired" }, { status }) : Response.json({ ok: true }));
  expired = true;
  await act(async () => { await client.refetchQueries({ queryKey: ["health"] }); });
  await tick();
  expect(container.textContent).toContain("Sign in to Arise");
  expect(container.textContent).not.toContain("Authenticated area");
});

test("lost apply response recovers from the body banner with identical confirmation and idempotency key", async () => {
  const submitted: string[] = [];
  const { container } = await mount(h(Surface), (url, init) => {
    if (url.endsWith("/inspect")) return Response.json(reviewFixture());
    if (url.endsWith("/apply")) {
      submitted.push(String(init?.body));
      if (submitted.length === 1) throw new Error("Response lost");
      if (submitted.length === 2) return Response.json({ error: "Daemon restarting" }, { status: 503 });
      return Response.json({ ok: true, operationId: "operation-fixture", reused: true }, { status: 202 });
    }
    if (url.includes("/operations/")) return Response.json(operationFixture({ outcome: "aborted", state: "aborted" }));
    return defaultResponse(url);
  });
  await click(container, "v1.1.0");
  await click(container, "Upgrade");
  await click(container, "Confirm upgrade");
  await click(container, "v1.1.0");
  expect(banner(container)?.textContent).toContain("Response lost");
  await click(required(banner(container)), "Recover submitted upgrade");
  expect(banner(container)?.textContent).toContain("Daemon restarting");
  await click(required(banner(container)), "Recover submitted upgrade");
  expect(submitted).toHaveLength(3);
  expect(new Set(submitted).size).toBe(1);
  expect(operationId()).toBe("operation-fixture");
});

test("cancel uses mounted route and reload appears only after committed build verification", async () => {
  saveOperation("operation-fixture");
  let committed = false;
  let cancellations = 0;
  const { container } = await mount(h(Surface), (url) => {
    if (url.includes("/cancel")) { cancellations += 1; return Response.json({ ok: true }); }
    if (url.includes("/operations/")) return Response.json(operationFixture(committed ? { outcome: "committed", state: "committed", seq: 2 } : {}));
    return defaultResponse(url);
  });
  await click(container, "Cancel upgrade");
  expect(cancellations).toBe(1);
  committed = true;
  await click(container, "Resume monitoring");
  expect(container.textContent).not.toContain("Reload dashboard");
  expect(findButton(container, "Acknowledge result")).toBeUndefined();
  await click(container, "Verify running build");
  expect(container.textContent).toContain("Committed target version and build confirmed");
  expect(container.textContent).toContain("Reload dashboard");
  await click(container, "Dismiss verified upgrade");
  expect(operationId()).toBeNull();
  expect(banner(container)).toBeNull();
});

test("operation storage rejects invalid ids and never clears a different operation", () => {
  browser.localStorage.setItem("arise.upgrade.operation", "invalid/id");
  expect(operationId()).toBeNull();
  saveOperation("new-operation");
  expect(forgetOperation("old-operation")).toBeNull();
  expect(operationId()).toBe("new-operation");
});

test("a version change reloads catalog eligibility before offering Upgrade again", async () => {
  let version = "1.1.0";
  let reads = 0;
  const refreshedCatalog = Promise.withResolvers<Response>();
  const { container, client } = await mount(h(Surface), (url) => {
    if (url.endsWith("/version")) return Response.json({ ...identityFixture(), productVersion: version });
    if (url.includes("/upgrade/versions")) {
      reads += 1;
      if (version !== "1.1.0") return refreshedCatalog.promise;
      return Response.json({ status: "fresh", checkedAt: null, versions: [newer] });
    }
    return defaultResponse(url);
  });
  await waitForUi(() => findButton(container, "v1.1.0") !== undefined, "initial daemon version");
  await act(async () => required(findButton(container, "v1.1.0")).click());
  await waitForUi(() => findButton(container, "Upgrade") !== undefined, "initial Upgrade button");

  version = "1.3.0";
  await act(async () => { await client.refetchQueries({ queryKey: ["version"] }); });
  await waitForUi(() => reads >= 2 && findButton(container, "v1.3.0") !== undefined, "refreshed catalog request");
  expect(findButton(container, "Upgrade")).toBeUndefined();

  await act(async () => {
    refreshedCatalog.resolve(Response.json({
      status: "fresh", checkedAt: null, versions: [{ ...newer, relation: "older" }],
    }));
  });
  await waitForUi(() => container.querySelector('[aria-label="Select a release"]') !== null, "refreshed release picker");
  await releaseOption(container, newer.version);
  const releaseRow = () => [...container.querySelectorAll('[role="option"]')].find((item) => item.textContent?.includes(`${newer.version} ·`));
  await waitForUi(() => releaseRow()?.textContent?.endsWith(" · older") === true, "refreshed release eligibility");
  expect(reads).toBe(2);
  expect(findButton(container, "Upgrade")).toBeUndefined();
});

test("acknowledging a pruned operation restores the version picker without verifying the result", async () => {
  saveOperation("pruned-operation");
  const { container } = await mount(h(Surface), (url) => url.includes("/operations/")
    ? Response.json({ code: "not-found", error: "unknown operation" }, { status: 404 })
    : defaultResponse(url));
  await click(container, "v1.1.0");
  expect(options(container).disabled).toBe(true);
  expect(banner(container)?.textContent).toContain("Its result could not be verified");
  expect(findButton(container, "Reload dashboard")).toBeUndefined();
  await click(container, "Acknowledge missing operation");
  expect(operationId()).toBeNull();
  expect(banner(container)).toBeNull();
  expect(options(container).disabled).toBe(false);
});

test.each(["aborted", "committed"] as const)("blocked storage does not prevent finishing a %s upgrade", async (outcome) => {
  let reloads = 0;
  const locationDescriptor = Object.getOwnPropertyDescriptor(globalThis, "location");
  Object.defineProperty(globalThis, "location", { configurable: true, value: { reload: () => { reloads += 1; } } });
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true, value: {
      getItem: () => { throw new Error("disabled"); },
      setItem: () => { throw new Error("disabled"); },
    },
  });
  try {
    const { container } = await mount(h(Surface), (url) => {
      if (url.endsWith("/inspect")) return Response.json(reviewFixture());
      if (url.endsWith("/apply")) return Response.json({ operationId: "operation-fixture" });
      if (url.includes("/operations/")) return Response.json(operationFixture({ state: outcome, outcome }));
      return defaultResponse(url);
    });
    await click(container, "v1.1.0");
    await click(container, "Upgrade");
    await click(container, "Confirm upgrade");
    expect(banner(container)?.textContent).toContain("storage is unavailable");
    if (outcome === "committed") {
      await click(container, "Verify running build");
      await click(container, "Reload dashboard");
    } else await click(container, "Acknowledge result");
    expect(banner(container)).toBeNull();
    expect(container.textContent).toContain("Could not clear the saved operation");
    expect(options(container).disabled).toBe(false);
    expect(reloads).toBe(outcome === "committed" ? 1 : 0);
  } finally {
    if (locationDescriptor) Object.defineProperty(globalThis, "location", locationDescriptor);
    else Reflect.deleteProperty(globalThis, "location");
    Object.defineProperty(globalThis, "localStorage", { configurable: true, writable: true, value: browser.localStorage });
  }
});
