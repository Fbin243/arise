import { expect, test, type Page } from "playwright/test";
import { preview, type PreviewServer } from "vite";
import type { QuestDetail } from "../src/api";
import { identityFixture } from "../src/upgrade-fixtures";

const missingId = "26edc94b-956b-4534-b4e7-c27dd5884ac5";
let server: PreviewServer;

test.beforeAll(async () => {
  server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
});
test.afterAll(async () => {
  await server?.close();
});

async function mockQuests(page: Page, quest?: QuestDetail) {
  const replies = new Map<string, unknown>([
    ["/api/status", { stop: false }],
    ["/api/quests", []],
    ["/api/repos", []],
    ["/api/providers", []],
    ["/api/version", identityFixture()],
    ["/api/upgrade/preferences", { automaticChecks: false }],
    ["/api/health/doctor", { status: "ok", checks: [] }],
  ]);
  if (quest) {
    const path = `/api/quests/${quest.id}`;
    replies.set(path, quest);
    replies.set(`${path}/transcript`, {
      sessions: [{
        sessionId: "fixture-transcript", agent: "fixture", title: "Workspace transcript", created: 1, cost: 0,
        entries: Array.from({ length: 2000 }, (_, index) => ({
          kind: "text", ts: index + 1, text: `Transcript entry ${index + 1}`, truncated: false,
        })),
      }],
    });
    replies.set(`${path}/timeline`, { transitions: [], costs: [] });
    replies.set(`${path}/workdir/changes`, { available: false });
    replies.set(`${path}/workdir/ranges`, { ranges: [] });
  }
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
  return () => detailRequests;
}

function previewUrl() {
  const address = server.httpServer.address();
  if (address === null || typeof address === "string") throw new Error("Missing dashboard preview address");
  return `http://127.0.0.1:${address.port}/#/quests`;
}

test("a missing quest shows not found without retrying", async ({ page }) => {
  const detailRequests = await mockQuests(page);
  await page.clock.install();
  await page.goto(previewUrl());
  await expect(page.getByText("No quests yet")).toBeVisible();
  await page.evaluate((id) => { window.location.hash = `/quests/${id}`; }, missingId);
  await expect(page.getByRole("alert").filter({ hasText: /^not found$/ })).toBeVisible();
  await expect(page.getByText("Loading quest…")).toHaveCount(0);

  await page.clock.runFor(8_000);
  expect(detailRequests()).toBe(1);
});

const workspaceQuest: QuestDetail = {
  id: "workspace", repoId: null, title: "Workspace fixture", branch: null, slug: "workspace",
  stage: "done", activity: "idle", status: "done", lane: "done", needsHumanReason: null,
  worktree: "/fixture/workspace", pause: null, progress: [], labels: {}, facts: {},
  plan: null, fixLoops: 0, costUsd: 0, createdAt: 0, startedAt: null, updatedAt: 0,
  sessions: [], sessionId: null, prompt: "Inspect the workspace.", pipeline: "fixture",
  route: null, events: [{ id: "event", ts: 1, kind: "completed", detail: "Workspace inspected" }], costs: [], steps: [],
};

async function documentHeight(page: Page) {
  return page.evaluate(() => ({
    scroll: document.documentElement.scrollHeight,
    client: document.documentElement.clientHeight,
  }));
}

test("the quest workspace fills the desktop viewport and stacks below 1100px", async ({ page }) => {
  await mockQuests(page, workspaceQuest);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`${previewUrl()}/${workspaceQuest.id}`);
  await expect(page.getByRole("heading", { name: workspaceQuest.title })).toBeVisible();
  const workspace = page.locator(".quest-workspace");
  const questPane = workspace.locator(".workspace-quest");
  await page.locator("[data-log-session] summary").click();
  await expect(page.getByText("Transcript entry 2000", { exact: true })).toBeAttached();
  for (const [width, height] of [[1280, 720], [1440, 900], [1100, 720]] as const) {
    await page.setViewportSize({ width, height });
    await expect(workspace).toHaveCSS("flex-direction", "row");
    expect(await documentHeight(page), `${width}×${height}`).toEqual({ scroll: height, client: height });
    await expect(workspace).toBeInViewport({ ratio: 1 });
    await expect(page.locator("[data-page-header]")).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole("heading", { name: workspaceQuest.title })).toBeInViewport({ ratio: 1 });
    const scrolled = await questPane.evaluate((pane) => {
      pane.scrollTop = pane.scrollHeight;
      return { top: pane.scrollTop, max: pane.scrollHeight - pane.clientHeight, documentTop: window.scrollY };
    });
    expect(scrolled.max).toBeGreaterThan(0);
    expect(Math.abs(scrolled.top - scrolled.max)).toBeLessThanOrEqual(1);
    expect(scrolled.documentTop).toBe(0);
  }
  await page.setViewportSize({ width: 1099, height: 720 });
  await expect(workspace).toHaveCSS("flex-direction", "column");
  const narrow = await documentHeight(page);
  expect(narrow.scroll).toBeGreaterThan(narrow.client);

  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByRole("button", { name: "Back to Kanban", exact: false }).click();
  await expect(page.getByText("No quests yet")).toBeVisible();
  await expect(page.locator("main")).toHaveCSS("display", "block");
});
