import { expect, test, type Locator, type Page } from "playwright/test";
import { preview, type PreviewServer } from "vite";
import type { QuestDetail } from "../src/api";
import { identityFixture } from "../src/upgrade-fixtures";

const missingId = "26edc94b-956b-4534-b4e7-c27dd5884ac5";
const failedQuest: QuestDetail = {
  id: "failed", repoId: "repo", title: "Failed backup", branch: null, slug: "failed-backup",
  stage: "implement", activity: "blocked", status: "needs_input", lane: "needs_you",
  needsHumanReason: "Backup step failed", worktree: null, pause: null, progress: [], labels: {}, facts: {},
  plan: null, fixLoops: 0, costUsd: 0, createdAt: 0, startedAt: null, updatedAt: 0,
  sessions: [], sessionId: null, prompt: "Back up the data.", pipeline: "backup", route: null,
  events: [], costs: [], steps: [],
};
let server: PreviewServer;

test.beforeAll(async () => {
  server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
});
test.afterAll(async () => {
  await server?.close();
});

function previewUrl(path: string) {
  const address = server.httpServer.address();
  if (address === null || typeof address === "string") throw new Error("Missing dashboard preview address");
  return `http://127.0.0.1:${address.port}/#${path}`;
}

function baseReplies() {
  return new Map<string, unknown>([
    ["/api/status", { stop: false }],
    ["/api/quests", []],
    ["/api/repos", []],
    ["/api/providers", []],
    ["/api/version", identityFixture()],
    ["/api/upgrade/preferences", { automaticChecks: false }],
    ["/api/health/doctor", { status: "ok", checks: [] }],
  ]);
}

test("a missing quest shows not found without retrying", async ({ page }) => {
  const replies = baseReplies();
  let detailRequests = 0;
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (pathname === `/api/quests/${missingId}` && request.method() === "GET") {
      detailRequests += 1;
      return route.fulfill({ status: 404, json: { error: "not found" } });
    }
    if (pathname === "/api/events") return route.fulfill({ status: 204 });
    const json = replies.get(pathname);
    return json === undefined ? route.fulfill({ status: 404 }) : route.fulfill({ json });
  });

  await page.clock.install();
  await page.goto(previewUrl("/quests"));
  await expect(page.getByText("No quests yet")).toBeVisible();
  await page.evaluate((id) => { window.location.hash = `/quests/${id}`; }, missingId);
  await expect(page.getByRole("alert").filter({ hasText: /^not found$/ })).toBeVisible();
  await expect(page.getByText("Loading quest…")).toHaveCount(0);

  await page.clock.runFor(8_000);
  expect(detailRequests).toBe(1);
});

async function openFailedQuest(page: Page) {
  const path = `/api/quests/${failedQuest.id}`;
  const replies = baseReplies();
  replies.set(path, failedQuest);
  replies.set(`${path}/transcript`, { sessions: [] });
  replies.set(`${path}/timeline`, { transitions: [], costs: [] });
  const writes: string[] = [];
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (request.method() === "POST") writes.push(pathname);
    if (pathname === "/api/events") return route.fulfill({ status: 204 });
    const json = replies.get(pathname);
    return json === undefined ? route.fulfill({ status: 404 }) : route.fulfill({ json });
  });
  await page.goto(previewUrl(`/quests/${failedQuest.id}`));
  await expect(page.getByRole("heading", { name: failedQuest.title })).toBeVisible();
  return writes;
}

async function expectFocusThenTab(opener: Locator, next: Locator) {
  expect(await opener.evaluate((element) => element === document.activeElement), "dismissal restores focus immediately").toBe(true);
  await opener.page().keyboard.press("Tab");
  await expect(next).toBeFocused();
}

for (const reducedMotion of ["no-preference", "reduce"] as const) {
  for (const key of ["Escape", "Enter"] as const) {
    test(`Stop all returns keyboard focus after ${key} (${reducedMotion})`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion });
      const writes = await openFailedQuest(page);
      const header = page.locator("header[data-page-header]");
      const opener = header.locator('button[aria-label="Stop all"]');
      await opener.press("Enter");
      const dialog = page.getByRole("dialog", { name: "Stop all projects?" });
      await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
      await page.keyboard.press(key);
      await expectFocusThenTab(opener, header.getByRole("button", { name: "Restart", exact: true }));
      expect(writes).toEqual([]);
    });
  }

  test(`Cancel returns focus to the quest restart action (${reducedMotion})`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion });
    const writes = await openFailedQuest(page);
    const opener = page.getByRole("button", { name: "Restart from beginning" });
    await opener.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Restart from the beginning?" });
    await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expectFocusThenTab(opener, page.getByRole("button", { name: "Reject", exact: true }));
    expect(writes).toEqual([]);
  });
}

test("Cancel returns focus to the clicked control even when pointer activation leaves focus elsewhere", async ({ page }) => {
  const writes = await openFailedQuest(page);
  const header = page.locator("header[data-page-header]");
  const stopAll = header.locator('button[aria-label="Stop all"]');
  const restart = page.getByRole("button", { name: "Restart from beginning" });
  for (const opener of [stopAll, restart]) {
    const priorFocus = header.getByRole("button", { name: "Restart", exact: true });
    await priorFocus.focus();
    await opener.evaluate((element) => {
      element.addEventListener("mousedown", (event) => event.preventDefault(), { once: true });
    });
    await opener.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
    await page.keyboard.press("Enter");
    expect(await opener.evaluate((element) => element === document.activeElement)).toBe(true);
  }
  expect(writes).toEqual([]);
});
