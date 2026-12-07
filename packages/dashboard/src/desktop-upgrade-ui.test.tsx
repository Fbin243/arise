import { afterAll, afterEach, expect, test } from "bun:test";
import { createApiClient } from "@arise/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Window } from "happy-dom";
import { act } from "react";
import { setHttpClient } from "./api";
import { DaemonVersionButton } from "./components/upgrade/DaemonVersionButton";
import type { DesktopBridge, DesktopSnapshot } from "./desktop-updater";
import { identityFixture } from "./upgrade-fixtures";
import { useUpgradeActions } from "./use-upgrade-actions";

const browser = new Window({ url: "http://desktop.test" });
const original = new Map<string, PropertyDescriptor | undefined>();
for (const [name, value] of Object.entries({
  window: browser, document: browser.document, localStorage: browser.localStorage, Node: browser.Node,
  Element: browser.Element, HTMLElement: browser.HTMLElement, MutationObserver: browser.MutationObserver,
  IS_REACT_ACT_ENVIRONMENT: true,
})) {
  original.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
}
const { createRoot } = await import("react-dom/client");
let cleanup = () => {};
afterEach(async () => {
  await act(async () => cleanup());
  Reflect.deleteProperty(browser, "__ARISE_UPDATER__");
});
afterAll(async () => {
  for (const [name, descriptor] of original) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
  await browser.happyDOM.close();
});

function Surface() {
  return <DaemonVersionButton actions={useUpgradeActions()} />;
}

const review = {
  id: "native-review", version: "2.0.0", notes: "<script>signed notes stay text</script>", publishedAt: "2026-12-02T00:00:00.000Z",
  package: { size: 100, buildId: "authenticated-build", sha256: "authenticated-hash" },
};
function snapshot(overrides: Partial<DesktopSnapshot> = {}): DesktopSnapshot {
  return {
    protocol: 1, shellVersion: "1.2.0", target: "darwin-aarch64", canReview: true, canDownload: true, canInstall: false,
    blocker: "Installation is disabled until independent recovery is available.", phase: "idle", review: null,
    downloaded: 0, error: null, ...overrides,
  };
}

async function mount(overrides: Partial<DesktopBridge> = {}) {
  const calls: unknown[] = [];
  const requests: string[] = [];
  const bridge: DesktopBridge = {
    protocol: 1,
    status: async () => snapshot(),
    review: async (tag) => { calls.push(["review", tag]); return snapshot({ phase: "available", review }); },
    download: async (id) => { calls.push(["download", id]); return snapshot({ phase: "downloaded", review, downloaded: 100 }); },
    cancel: async () => { calls.push(["cancel"]); return snapshot({ phase: "cancelled" }); },
    install: async (id, confirmed) => { calls.push(["install", id, confirmed]); return snapshot({ phase: "installing", review }); },
    ...overrides,
  };
  Reflect.defineProperty(browser, "__ARISE_UPDATER__", { configurable: true, value: bridge });
  const identity = identityFixture();
  identity.installation = { ...identity.installation, kind: "desktop-sidecar", applyMechanism: "desktop", canApply: true };
  setHttpClient(createApiClient("http://desktop.test", async (input) => {
    const url = String(input);
    requests.push(url);
    if (url.includes("/version")) return Response.json(identity);
    return Response.json({ stale: false, availability: "unknown" });
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  cleanup = () => { root.unmount(); client.clear(); container.remove(); };
  await act(async () => root.render(<QueryClientProvider client={client}><Surface /></QueryClientProvider>));
  await act(async () => { await Bun.sleep(30); });
  await click(container, "v1.1.0");
  return { container, calls, requests };
}

async function click(container: HTMLElement, label: string, twice = false) {
  const node = [...container.querySelectorAll("button")].find((element) => element.textContent === label);
  if (!node) throw new Error(`Missing button: ${label}`);
  await act(async () => { node.click(); if (twice) node.click(); });
  await act(async () => { await Bun.sleep(15); });
}

async function disclose(container: HTMLElement, title: string) {
  const summary = [...container.querySelectorAll("summary")].find((node) => node.textContent === title);
  if (!summary) throw new Error(`Missing disclosure: ${title}`);
  await act(async () => summary.click());
  await act(async () => { await Bun.sleep(15); });
}

test("native review and verified download bypass standalone apply and never imply installation support", async () => {
  const { container, calls, requests } = await mount();
  await click(container, "Check for updates", true);
  expect(calls).toEqual([["review", undefined]]);
  expect(container.textContent).toContain("Verified release 2.0.0");
  await disclose(container, "Release notes");
  expect(container.textContent).toContain(review.notes);
  await disclose(container, "Verification details");
  expect(container.textContent).toContain(review.publishedAt);
  expect(container.querySelector("script")).toBeNull();
  expect(container.textContent).toContain("authenticated-build");
  await disclose(container, "Updater details");
  expect(container.textContent).toContain("Private-release credentials stay in the shell environment");
  expect(container.querySelector('input[type="password"]')).toBeNull();
  await click(container, "Download verified desktop package", true);
  expect(calls).toEqual([["review", undefined], ["download", "native-review"]]);
  expect(container.textContent).toContain("Signature and hash verified");
  expect(container.textContent).toContain("memory-only");
  expect(container.querySelector("progress")?.value).toBe(100);
  await click(container, "Install and restart");
  expect(calls).toHaveLength(2);
  expect(requests.some((url) => url.includes("/inspect") || url.includes("/apply"))).toBe(false);
});

test("download cancellation is native and progress remains bounded by the reviewed package", async () => {
  let current = snapshot({ phase: "downloading", review, downloaded: 40 });
  let cancellations = 0;
  const { container } = await mount({
    status: async () => current,
    cancel: async () => { cancellations += 1; current = snapshot({ phase: "cancelled" }); return current; },
  });
  expect(container.querySelector("progress")?.value).toBe(40);
  await click(container, "Cancel desktop request");
  expect(cancellations).toBe(1);
  expect(container.textContent).toContain("cancelled");
  expect(container.querySelector("progress")).toBeNull();
});

test("validated macOS installation requires a review-bound explicit backup and quest confirmation", async () => {
  const ready = snapshot({ canInstall: true, phase: "downloaded", review, downloaded: 100 });
  const { container, calls, requests } = await mount({ status: async () => ready });
  await click(container, "Install and restart", true);
  expect(calls).toEqual([]);
  const checkbox = [...container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find((node) => node.parentElement?.textContent?.includes("Pause new quests"));
  if (!checkbox) throw new Error("Missing installation acknowledgement");
  await act(async () => checkbox.click());
  await click(container, "Install and restart", true);
  expect(calls).toEqual([["install", "native-review", true]]);
  expect(calls).toHaveLength(1);
  expect(requests.some((url) => url.includes("/apply") || url.includes("/inspect"))).toBe(false);
});

test.each(["committed", "rolled-back", "recovery-required"] as const)("reopened dashboard reconciles durable %s without replaying installation", async (phase) => {
  const { container, calls } = await mount({ status: async () => snapshot({ phase, review: null, error: phase === "rolled-back" ? "candidate failed; previous app restored" : null }) });
  expect(container.textContent).toContain(phase);
  expect(calls).toEqual([]);
});

test("native state is recoverable after a lost IPC response without replaying review or download", async () => {
  let lost = false;
  const { container, calls } = await mount({
    review: async () => { lost = true; throw new Error("Native response lost"); },
    status: async () => snapshot(lost ? { phase: "downloaded", review, downloaded: 100 } : {}),
  });
  await click(container, "Check for updates");
  expect(container.textContent).toContain("Native response lost");
  await click(container, "Refresh desktop status");
  expect(container.textContent).toContain("Signature and hash verified");
  expect(calls).toEqual([]);
});

test("reopened dashboards reconcile the native download and poll only while it is active", async () => {
  let reads = 0;
  const { container } = await mount({
    status: async () => {
      reads += 1;
      return snapshot({ phase: reads > 2 ? "downloaded" : "downloading", review, downloaded: reads > 2 ? 100 : 10 });
    },
  });
  expect(container.textContent).toContain("downloading");
  await act(async () => { await Bun.sleep(600); });
  expect(container.textContent).toContain("Signature and hash verified");
  const before = reads;
  await act(async () => { await Bun.sleep(550); });
  expect(reads).toBe(before);
});

test("incompatible native capabilities fail closed instead of falling back to standalone apply", async () => {
  const { container, calls, requests } = await mount({ status: async () => ({ ...snapshot(), canInstall: "yes" }) });
  expect(container.textContent).toContain("Unsupported native updater capability");
  await click(container, "Check for updates");
  expect(calls).toEqual([]);
  expect(requests.some((url) => url.includes("/inspect") || url.includes("/apply"))).toBe(false);
});

test("prereleases require explicit opt-in and a tag; automatic checks are not started", async () => {
  const { container, calls } = await mount();
  expect(calls).toEqual([]);
  const checkbox = container.querySelector<HTMLInputElement>('input[type="checkbox"]');
  if (!checkbox) throw new Error("Missing opt-in");
  await act(async () => checkbox.click());
  await click(container, "Check for updates");
  expect(calls).toEqual([]);
  const input = container.querySelector<HTMLInputElement>('input[type="text"]');
  if (!input) throw new Error("Missing prerelease tag");
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(browser.HTMLInputElement.prototype, "value")?.set;
    setter?.call(input, "v2.0.0-rc.1");
    input.dispatchEvent(new window.Event("input", { bubbles: true }));
  });
  await click(container, "Check for updates");
  expect(calls).toEqual([["review", "v2.0.0-rc.1"]]);
});

test("large release notes and verification details are deferred without hiding installation consent", async () => {
  const detailed = { ...review, notes: `${"Release information\n".repeat(2_000)}Last release note` };
  const { container, calls } = await mount({
    status: async () => snapshot({ canInstall: true, phase: "downloaded", review: detailed, downloaded: 100 }),
  });
  expect(container.textContent?.includes("Last release note")).toBe(false);
  expect(container.textContent).not.toContain("authenticated-hash");
  expect(container.textContent).toContain("Pause new quests");
  expect(container.querySelectorAll("pre")).toHaveLength(0);
  await disclose(container, "Release notes");
  expect(container.textContent).toContain(detailed.notes);
  expect(calls).toEqual([]);
});

test("a refreshed review never inherits installation consent from another release", async () => {
  let current = snapshot({ canInstall: true, phase: "downloaded", review, downloaded: 100 });
  const { container, calls } = await mount({ status: async () => current });
  const consent = () => [...container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')]
    .find((node) => node.parentElement?.textContent?.includes("Pause new quests"));
  const checkbox = consent();
  if (!checkbox) throw new Error("Missing installation consent");
  await act(async () => checkbox.click());
  const install = () => [...container.querySelectorAll("button")].find((node) => node.textContent === "Install and restart");
  expect(install()?.disabled).toBe(false);
  current = { ...current, review: { ...review, id: "another-review", version: "2.1.0" } };
  await click(container, "Refresh desktop status");
  expect(consent()?.checked).toBe(false);
  expect(install()?.disabled).toBe(true);
  expect(calls).toEqual([]);
});
