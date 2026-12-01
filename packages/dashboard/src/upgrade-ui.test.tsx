import { afterAll, afterEach, expect, test } from "bun:test";
import { createApiClient } from "@arise/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Window } from "happy-dom";
import { act, type ReactNode } from "react";
import { setHttpClient } from "./api";
import { UpgradeControls } from "./components/upgrade/UpgradeControls";
import { ProgressHistory } from "./components/upgrade/UpgradeProgress";
import { identityFixture, operationFixture, reviewFixture } from "./upgrade-fixtures";
import { appendProgress, type ProgressRecord } from "./upgrade-model";
import { SessionGate } from "./components/SessionGate";
import { UpgradeBanner } from "./components/upgrade/UpgradeBanner";
import { UpgradeReview } from "./components/upgrade/UpgradeReview";
import { VersionBadge } from "./components/VersionBadge";
import { AriseSection } from "./components/settings/AriseSection";
import { operationId, saveOperation } from "./upgrade-storage";

const browser = new Window({ url: "http://upgrade.test" });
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
  await act(async () => root.render(<QueryClientProvider client={client}>{node}</QueryClientProvider>));
  await tick();
  return { container, client };
}

async function tick() {
  await act(async () => { await Bun.sleep(25); });
}

async function click(container: HTMLElement, label: string, twice = false) {
  const element = [...container.querySelectorAll("button")].find((item) => item.textContent === label);
  if (!element) throw new Error(`Missing button: ${label}`);
  await act(async () => { element.click(); if (twice) element.click(); });
  await tick();
}

test("unsupported installations keep Upgrade visible, explain manual steps and never inspect/apply", async () => {
  const requests: string[] = [];
  const identity = identityFixture();
  identity.installation = {
    kind: "desktop-sidecar", canApply: false, reason: "Managed by desktop", destination: "/fixture/app",
    manual: { title: "Update the desktop app", steps: ["Quit Arise", "Replace official app package"], doc: "docs/desktop.md" },
  };
  const { container } = await mount(<UpgradeControls />, (url) => {
    requests.push(url);
    if (url.includes("/version")) return Response.json(identity);
    return Response.json({ stale: false, availability: "unknown", reason: { code: "offline", message: "Catalog offline" } });
  });
  await click(container, "Upgrade");
  expect(container.textContent).toContain("Update the desktop app");
  expect(container.textContent).toContain("Quit Arise");
  await click(container, "Check for updates");
  expect(requests.some((url) => url.includes("refresh=true"))).toBe(true);
  expect(requests.some((url) => url.includes("/apply") || url.includes("/inspect"))).toBe(false);
});

test("review double click submits once, stores only operation id and refuses wrong running build", async () => {
  let apply = 0;
  const identity = identityFixture();
  identity.buildId = "wrong-build";
  const { container } = await mount(<UpgradeControls />, (url, init) => {
    if (url.includes("/version")) return Response.json(identity);
    if (url.includes("/inspect")) return Response.json(reviewFixture());
    if (url.includes("/apply")) {
      apply += 1;
      expect(JSON.parse(String(init?.body))).toMatchObject({ inspectionToken: "review-secret", confirm: "review-digest" });
      return Response.json({ ok: true, operationId: "operation-fixture", reused: false }, { status: 202 });
    }
    if (url.includes("/operations/")) return Response.json(operationFixture({ state: "committed", display: "done", outcome: "committed" }));
    return Response.json({ stale: false, availability: "unknown" });
  });
  await click(container, "Upgrade");
  expect(container.textContent).toContain("Save unsaved drafts");
  expect(container.textContent).toContain("Whole home");
  await click(container, "Confirm upgrade", true);
  expect(apply).toBe(1);
  expect(browser.localStorage.length).toBe(1);
  expect(operationId()).toBe("operation-fixture");
  await click(container, "Verify running build");
  expect(container.textContent).toContain("does not match");
  expect(container.textContent).not.toContain("Reload dashboard");
});

test("10,000 observations retain 200 transitions and mount one bounded page", async () => {
  let records: ProgressRecord[] = [];
  for (let seq = 1; seq <= 10_000; seq += 1) records = appendProgress(records, { seq, text: "validating" });
  const { container } = await mount(<ProgressHistory records={records} />, () => Response.json({}));
  expect(records).toHaveLength(200);
  expect(container.querySelectorAll("ol > li").length).toBeLessThanOrEqual(100);
  expect(container.textContent).toContain("9801");
  expect(container.textContent).not.toContain("review-secret");
});

test("version query is shared, preserves last-known on disconnect and authenticated content remains mounted", async () => {
  let offline = false;
  let versions = 0;
  const { container, client } = await mount(<SessionGate><VersionBadge /><VersionBadge /></SessionGate>, (url) => {
    if (offline) throw new Error("Restarting");
    if (url.includes("/version")) { versions += 1; return Response.json(identityFixture()); }
    return Response.json({ ok: true });
  });
  expect(container.textContent).toContain("v1.1.0");
  expect(versions).toBe(1);
  offline = true;
  await act(async () => { await client.refetchQueries(); });
  await tick();
  expect(container.textContent).toContain("disconnected");
});

test("Settings and the badge share the daemon identity without release data", async () => {
  let versions = 0;
  const { container } = await mount(<><AriseSection /><VersionBadge /></>, (url) => {
    if (url.includes("/version")) { versions += 1; return Response.json(identityFixture()); }
    return Response.json({ error: "offline" }, { status: 503 });
  });
  const badges = [...container.querySelectorAll("[data-testid=arise-version]")];
  expect(badges).toHaveLength(2);
  expect(badges.map((badge) => badge.textContent)).toEqual(["v1.1.0", "v1.1.0"]);
  expect(container.textContent).toContain("/fixture/arise");
  expect(versions).toBe(1);
});

test("Settings and the badge never invent a version before a successful daemon read", async () => {
  const { container } = await mount(<><AriseSection /><VersionBadge /></>,
    () => Response.json({ error: "unauthorized" }, { status: 401 }));
  const badges = [...container.querySelectorAll("[data-testid=arise-version]")];
  expect(badges).toHaveLength(2);
  expect(badges.map((badge) => badge.textContent)).toEqual(["Version unavailable", "Version unavailable"]);
});

test("banner shares checks and dismissal does not hide a new target", async () => {
  let target = "1.2.0";
  let checks = 0;
  const { container } = await mount(<><UpgradeBanner /><UpgradeControls /></>, (url) => {
    if (url.includes("/version")) return Response.json(identityFixture());
    checks += 1;
    return Response.json({ stale: false, availability: "available", updateAvailable: true,
      latest: { version: target, notesUrl: "https://example.test/notes" }, checkedAt: Date.now() });
  });
  expect(checks).toBe(1);
  await click(container, "Dismiss");
  expect(container.querySelector("aside")).toBeNull();
  target = "1.3.0";
  await click(container, "Check for updates");
  expect(container.querySelector("aside")?.textContent).toContain("1.3.0");
  expect(checks).toBe(2);
});

test("600 pack findings stay paged and block confirmation", async () => {
  let confirmed = false;
  const blockers = Array.from({ length: 600 }, (_, index) => ({ code: `pack-${String(index)}`, message: "Requires newer runtime" }));
  const review = reviewFixture({ canApply: false, blockers, packs: { blockers: 600, warnings: 0 } });
  const { container } = await mount(<UpgradeReview review={review} pending={false} onConfirm={() => { confirmed = true; }} />, () => Response.json({}));
  expect(container.querySelectorAll("li").length).toBeLessThanOrEqual(100);
  expect(container.textContent).toContain("600 pack blockers");
  await click(container, "Confirm upgrade");
  expect(confirmed).toBe(false);
});

test("cross-tab operation discovery resumes rollback guidance without applying", async () => {
  const methods: string[] = [];
  const { container } = await mount(<UpgradeControls />, (url, init) => {
    methods.push(init?.method ?? "GET");
    if (url.includes("/version")) return Response.json(identityFixture());
    if (url.includes("/operations/")) return Response.json(operationFixture({ outcome: "rolled-back", state: "rolled-back", guidance: "Old version restored" }));
    return Response.json({ stale: true, availability: "unknown", reason: { message: "Offline" } });
  });
  await act(async () => {
    browser.localStorage.setItem("arise.upgrade.operation", "operation-fixture");
    browser.dispatchEvent(new browser.StorageEvent("storage", { key: "arise.upgrade.operation", newValue: "operation-fixture" }));
  });
  await tick();
  expect(container.textContent).toContain("Old version restored");
  expect(container.textContent).not.toContain("Reload dashboard");
  expect(methods.every((method) => method === "GET")).toBe(true);
});

test.each([401, 403])("authentication failure %s removes cached authenticated content", async (status) => {
  let expired = false;
  const { container, client } = await mount(<SessionGate><span>Authenticated area</span></SessionGate>,
    () => expired ? Response.json({ error: "expired" }, { status }) : Response.json({ ok: true }));
  expired = true;
  await act(async () => { await client.refetchQueries({ queryKey: ["health"] }); });
  await tick();
  expect(container.textContent).toContain("Sign in to Arise");
  expect(container.textContent).not.toContain("Authenticated area");
});

test("lost apply response recovers with identical confirmation and idempotency key", async () => {
  const submitted: string[] = [];
  const { container } = await mount(<UpgradeControls />, (url, init) => {
    if (url.includes("/version")) return Response.json(identityFixture());
    if (url.includes("/inspect")) return Response.json(reviewFixture());
    if (url.includes("/apply")) {
      submitted.push(String(init?.body));
      if (submitted.length === 1) throw new Error("Response lost");
      return Response.json({ ok: true, operationId: "operation-fixture", reused: true }, { status: 202 });
    }
    if (url.includes("/operations/")) return Response.json(operationFixture({ outcome: "aborted", state: "aborted" }));
    return Response.json({ stale: false, availability: "unknown" });
  });
  await click(container, "Upgrade");
  await click(container, "Confirm upgrade");
  expect(container.textContent).toContain("Response lost");
  await click(container, "Recover submitted upgrade");
  expect(submitted).toHaveLength(2);
  expect(submitted[0]).toBe(submitted[1]);
});

test("cancel uses mounted route and reload appears only after committed build verification", async () => {
  saveOperation("operation-fixture");
  let committed = false;
  let cancellations = 0;
  const { container } = await mount(<UpgradeControls />, (url) => {
    if (url.includes("/version")) return Response.json(identityFixture());
    if (url.includes("/cancel")) { cancellations += 1; return Response.json({ ok: true }); }
    if (url.includes("/operations/")) return Response.json(operationFixture(committed ? { outcome: "committed", state: "committed", seq: 2 } : {}));
    return Response.json({ stale: false, availability: "up-to-date" });
  });
  await click(container, "Cancel upgrade");
  expect(cancellations).toBe(1);
  committed = true;
  await click(container, "Resume monitoring");
  expect(container.textContent).not.toContain("Reload dashboard");
  await click(container, "Verify running build");
  expect(container.textContent).toContain("Committed target version and build confirmed");
  expect(container.textContent).toContain("Reload dashboard");
});

test("Arise settings always show daemon identity and check-only does not inspect or apply", async () => {
  const requests: string[] = [];
  const { container } = await mount(<AriseSection />, (url) => {
    requests.push(url);
    if (url.includes("/version")) return Response.json(identityFixture());
    return Response.json({ stale: false, availability: "unknown", reason: { message: "Private release authentication missing" } });
  });
  expect(container.textContent).toContain("v1.1.0");
  expect(container.textContent).toContain("/fixture/arise");
  await click(container, "Check for updates");
  expect(container.textContent).toContain("authentication missing");
  expect(requests.some((url) => url.includes("/inspect") || url.includes("/apply"))).toBe(false);
});

test("operation storage rejects invalid ids and survives disabled storage without caching review secrets", () => {
  browser.localStorage.setItem("arise.upgrade.operation", "invalid/id");
  expect(operationId()).toBeNull();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true, value: {
      getItem: () => { throw new Error("disabled"); },
      setItem: () => { throw new Error("disabled"); },
    },
  });
  expect(operationId()).toBeNull();
  expect(saveOperation("operation-fixture")).toContain("storage is unavailable");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, writable: true, value: browser.localStorage });
});
