import { expect, test, type Locator, type Page } from "playwright/test";
import { preview, type PreviewServer } from "vite";
import type { QuestDetail } from "../src/api";
import { identityFixture } from "../src/upgrade-fixtures";

const narrow = { width: 390, height: 844 };
const eventCount = 40;

function questFixture(approval: boolean): QuestDetail {
  const id = approval ? "approval" : "completed";
  const finalEvent = approval ? "approval_requested" : "completed";
  return {
    id, repoId: "repo", title: approval ? "Approve the backup" : "Backup complete",
    branch: null, slug: id, stage: approval ? "review" : "done",
    activity: approval ? "blocked" : "idle", status: approval ? "awaiting_approval" : "done",
    lane: approval ? "needs_you" : "done", needsHumanReason: null, worktree: null,
    pause: null, progress: [], labels: {}, facts: {}, plan: null, fixLoops: 0, costUsd: 0,
    createdAt: 0, startedAt: 0, updatedAt: eventCount * 1000, sessions: [], sessionId: null,
    prompt: "Back up the data.", pipeline: "backup", route: null, costs: [],
    steps: [{
      id: "review", kind: "approval", stage: "review", bot: null,
      status: approval ? "wait" : "success", enteredAt: 1000, updatedAt: eventCount * 1000,
      needs: [], on: {}, attempts: 1, detail: null, outputFile: null, input: null, outputs: null,
      loops: { fail: 0, revise: 0, timeout: 0 }, retries: 0, resumes: 0, timeoutMin: null, maxWaitMin: null,
      sessionIds: [],
    }],
    events: Array.from({ length: eventCount }, (_, index) => ({
      id: `${id}-${index}`, ts: (index + 1) * 1000,
      kind: index === eventCount - 1 ? finalEvent : "progress",
      detail: `Backup record ${index}: ${"backup-archive-".repeat(35)}`,
    })),
  };
}

async function mockHttp(page: Page, quest: QuestDetail) {
  const path = `/api/quests/${quest.id}`;
  const replies = new Map<string, unknown>([
    ["/api/status", { stop: false }],
    ["/api/quests", []],
    ["/api/repos", []],
    ["/api/providers", []],
    ["/api/version", identityFixture()],
    ["/api/upgrade/preferences", { automaticChecks: false }],
    ["/api/health/doctor", { status: "ok", checks: [] }],
    [path, quest],
    [`${path}/transcript`, { sessions: [] }],
    [`${path}/timeline`, { transitions: [], costs: [] }],
    [`${path}/workdir/changes`, { available: false }],
    [`${path}/workdir/ranges`, { ranges: [] }],
    [`${path}/workdir/tree`, { available: false }],
  ]);
  await page.route("**/api/**", async (route) => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname === "/api/events") return route.fulfill({ status: 204 });
    const json = replies.get(pathname);
    return json === undefined ? route.fulfill({ status: 404 }) : route.fulfill({ json });
  });
}

let server: PreviewServer;
test.beforeAll(async () => {
  server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
});
test.afterAll(async () => {
  await server?.close();
});
test.use({ viewport: narrow, reducedMotion: "reduce" });

async function openQuest(page: Page, quest: QuestDetail) {
  await mockHttp(page, quest);
  const address = server.httpServer.address();
  if (address === null || typeof address === "string") throw new Error("Missing dashboard preview address");
  await page.goto(`http://127.0.0.1:${address.port}/#/quests/${quest.id}`);
  await expect(page.getByRole("heading", { name: quest.title })).toBeVisible();
  return page.locator("summary").filter({ hasText: /^Events$/ });
}

async function expectViewportWidth(page: Page, width: number, state: string) {
  const geometry = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
    viewport: window.innerWidth,
  }));
  expect(geometry, state).toEqual({ client: width, scroll: width, viewport: width });
}

async function expectLocalScroll(region: Locator) {
  await expect(region).toBeFocused();
  const initial = await region.evaluate((element) => ({
    documentX: window.scrollX,
    localX: element.scrollLeft,
    range: element.scrollWidth - element.clientWidth,
  }));
  expect(initial.documentX).toBe(0);
  expect(initial.localX).toBe(0);
  expect(initial.range).toBeGreaterThan(0);

  await region.press("ArrowRight");
  await expect.poll(() => region.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
  await region.evaluate((element) => { element.scrollLeft = element.scrollWidth; });

  const detail = await region.getByRole("columnheader", { name: "Detail" }).evaluate((header) => {
    const scrollArea = header.closest('[role="region"]');
    if (!(scrollArea instanceof HTMLElement)) throw new Error("Missing Events scroll region");
    const bounds = header.getBoundingClientRect();
    const left = scrollArea.getBoundingClientRect().left;
    return {
      left: bounds.left - left,
      right: bounds.right - (left + scrollArea.clientWidth),
      documentX: window.scrollX,
      localX: scrollArea.scrollLeft,
    };
  });
  expect(detail.left).toBeGreaterThanOrEqual(-1);
  expect(detail.right).toBeLessThanOrEqual(1);
  expect(detail.localX).toBe(initial.range);
  expect(detail.documentX).toBe(0);
}

async function expectFullTable(region: Locator) {
  const geometry = await region.evaluate((element) => {
    const table = element.querySelector("table");
    if (table === null) throw new Error("Missing Events table");
    const area = element.getBoundingClientRect();
    const bounds = table.getBoundingClientRect();
    return {
      left: bounds.left - area.left,
      right: bounds.right - area.right,
      overflow: element.scrollWidth - element.clientWidth,
    };
  });
  expect(geometry.left).toBeGreaterThanOrEqual(-1);
  expect(geometry.right).toBeLessThanOrEqual(1);
  expect(geometry.overflow).toBe(0);
}

for (const approval of [true, false]) {
  const quest = questFixture(approval);
  test(`${quest.status}: opening Events keeps overflow inside its tables`, async ({ page }) => {
    const summary = await openQuest(page, quest);
    const table = page.getByRole("table", { name: "Quest events" });
    await summary.click();
    await expect(table).toHaveCount(0);
    await expectViewportWidth(page, narrow.width, "Events closed");

    await summary.click();
    await expect(table).toBeVisible();
    await expectViewportWidth(page, narrow.width, "Events open");

    const earlierSummary = page.locator("summary").filter({ hasText: `Earlier events (${eventCount - 3})` });
    const recent = page.getByRole("region", { name: "Recent events" });
    const earlier = page.getByRole("region", { name: "Earlier events" });
    await earlierSummary.press("Tab");
    await expectLocalScroll(recent);

    await earlierSummary.click();
    await expect(table).toHaveCount(2);
    await expectViewportWidth(page, narrow.width, "Earlier events open");
    const more = page.getByRole("button", { name: "Show more events (12)" });
    await more.press("Tab");
    await expectLocalScroll(earlier);
    await more.click();
    await expect(earlier.getByText(/^Backup record 0:/)).toBeVisible();
    await expectViewportWidth(page, narrow.width, "Earlier events paginated");

    const wide = { width: 1440, height: 900 };
    await page.setViewportSize(wide);
    await expectViewportWidth(page, wide.width, "Events open on desktop");
    await expectFullTable(earlier);
    await expectFullTable(recent);
  });
}

test("an open Events history leaves vertical scrolling in the quest workspace", async ({ page }) => {
  await openQuest(page, { ...questFixture(true), branch: "backup" });
  await page.locator("summary").filter({ hasText: /^Earlier events/ }).click();
  const recent = page.getByRole("region", { name: "Recent events" });
  await recent.scrollIntoViewIfNeeded();
  const workspace = page.locator("[data-workspace-quest]");
  const geometry = await workspace.evaluate((element) => ({
    vertical: element.scrollTop,
    horizontal: element.scrollWidth - element.clientWidth,
  }));
  expect(geometry.vertical).toBeGreaterThan(0);
  expect(geometry.horizontal).toBe(0);
  await expectViewportWidth(page, narrow.width, "Events open in the workspace");
});
