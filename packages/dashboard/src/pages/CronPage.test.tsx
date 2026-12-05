import { expect, test } from "bun:test";
import { createApiClient } from "@arise/client";
import { act } from "react";
import { setHttpClient, type CronRun, type CronView, type EntryDetail } from "../api";
import { registryTestDom } from "../components/registry-test-dom";
import { changeMatcher } from "../live-changes";
import { RefreshScheduler } from "../live-scheduler";
import { ScopeProvider } from "../scope";
import { CronPage } from "./CronPage";

const { window, mount } = await registryTestDom();
const job: CronView = {
  id: "daily", key: "daily", source: "user", repoId: null, repoName: null, path: "/daily.yaml",
  enabled: true, schedule: "every 2h", timezone: null, concurrency: "skip", catchUp: false, deliver: [],
  then: { uses: "event.emit", with: { event: "custom.daily" } }, temp: null, template: false, running: false,
  nextRunAt: null, upcoming: [], lastRun: null, problems: [], warnings: [],
};
const run: CronRun = {
  id: "run-1", jobId: job.id, jobKey: job.key, trigger: "manual", status: "success",
  startedAt: 1, finishedAt: 2, detail: "", events: 1,
};
const pausedJob = { ...job, enabled: false };

async function settle() {
  await act(async () => { await Bun.sleep(25); });
}

function expectNoReload(container: ParentNode) {
  expect(container.textContent).not.toContain("New data available");
  expect([...container.querySelectorAll("button")].some((button) => button.textContent === "Reload" || button.textContent === "Updated, reload")).toBe(false);
}

test.each([
  { label: "Run now", nextAction: "Run now", request: "POST /api/cron/daily/run", body: null, response: { run }, initial: job, updated: { ...job, lastRun: run }, status: "Last success" },
  { label: "Disable", nextAction: "Enable", request: "PATCH /api/cron/daily?scope=user", body: { enabled: false }, response: { ok: true }, initial: job, updated: pausedJob, status: "paused" },
  { label: "Enable", nextAction: "Disable", request: "PATCH /api/cron/daily?scope=user", body: { enabled: true }, response: { ok: true }, initial: pausedJob, updated: job, status: "scheduled" },
])("$label refreshes the Cron list without a reload notice", async ({ label, nextAction, request, body, response, initial, updated, status }) => {
  const mutation = Promise.withResolvers<unknown>();
  const list = Promise.withResolvers<{ items: CronView[] }>();
  const calls: { request: string; body: unknown }[] = [];
  let reads = 0;
  let onRefreshRead = () => undefined;
  setHttpClient(createApiClient("http://registry.test", async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    if (method !== "GET") {
      calls.push({ request: `${method} ${url.pathname}${url.search}`, body: init?.body ? JSON.parse(String(init.body)) : null });
      return Response.json(await mutation.promise);
    }
    if (url.pathname === "/api/cron") {
      reads += 1;
      if (reads === 1) return Response.json({ items: [initial] });
      if (reads === 2) onRefreshRead();
      return Response.json(await list.promise);
    }
    return Response.json({ items: [] });
  }));
  const { container, client } = await mount(<ScopeProvider><CronPage route={{ tab: "cron", id: null }} /></ScopeProvider>);
  const scheduler = new RefreshScheduler(client, () => true);
  onRefreshRead = () => {
    scheduler.request(changeMatcher('[{"entity":"cron","entity_id":"daily"}]'));
  };
  try {
    const card = container.querySelector('[data-nav-item="daily"]');
    const action = card?.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
    expect(card?.textContent).toContain("Last never");
    await act(async () => action?.click());
    await settle();
    expect(action?.disabled).toBe(true);
    expect(calls).toEqual([{ request, body }]);
    expect(reads).toBe(1);
    expectNoReload(container);

    mutation.resolve(response);
    await settle();
    expect(reads).toBe(2);
    expect(card?.textContent).not.toContain(status);
    expectNoReload(container);

    list.resolve({ items: [updated] });
    await settle();
    expect(card?.textContent).toContain(status);
    expect(card?.querySelector<HTMLButtonElement>(`button[aria-label="${nextAction}"]`)?.disabled).toBe(false);
    expectNoReload(container);
  } finally {
    scheduler.stop();
  }
});

test("Cron job details hold a blurred draft until reload is confirmed", async () => {
  let description = "First server value";
  let reads = 0;
  setHttpClient(createApiClient("http://registry.test", async (input) => {
    if (new URL(String(input)).pathname !== "/api/cron/daily") return Response.json({ items: [] });
    reads += 1;
    const entry: EntryDetail = {
      id: job.id, source: "user", origin: null, enabled: true, path: job.path, problems: [], warnings: [],
      value: { description }, doc: { description }, files: { [job.path]: `description: ${description}\n` },
    };
    return Response.json(entry);
  }));
  const { container, client } = await mount(<ScopeProvider><CronPage route={{ tab: "cron", id: job.id }} /></ScopeProvider>);
  const field = [...container.querySelectorAll("input")].find((input) => input.value === description);
  if (!field) throw new Error("Missing cron description field");
  const scheduler = new RefreshScheduler(client, () => true);
  try {
    await act(async () => {
      field.focus();
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(field, "Local draft");
      field.dispatchEvent(new Event("input", { bubbles: true }));
      field.blur();
    });
    expect(document.activeElement).not.toBe(field);
    description = "Fresh server value";
    await act(async () => scheduler.request(changeMatcher('[{"entity":"registry","kind":"cron","entity_id":"daily"}]')));
    expect(reads).toBe(1);
    expect(field.value).toBe("Local draft");

    const notice = container.querySelector("[data-page-title] + [data-refresh-notice]");
    expect(notice?.textContent).toContain("New data available");
    const reload = notice?.querySelector("button");
    expect(reload?.textContent).toBe("Reload");
    await act(async () => reload?.click());
    const dialog = container.querySelector('dialog[aria-label="Discard unsaved changes?"]');
    expect(dialog?.hasAttribute("open")).toBe(true);
    expect(reads).toBe(1);
    await act(async () => dialog?.querySelector<HTMLButtonElement>('button[type="submit"]')?.click());
    await settle();
    expect(reads).toBe(2);
    expect(field.value).toBe(description);
    expectNoReload(container);
  } finally {
    scheduler.stop();
  }
});
