import { expect, test, type Page } from "playwright/test";
import { preview, type PreviewServer } from "vite";
import { identityFixture } from "../src/upgrade-fixtures";
import type { QuestDetail } from "../src/api";

const missingId = "26edc94b-956b-4534-b4e7-c27dd5884ac5";
let server: PreviewServer;

test.beforeAll(async () => {
  server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
});
test.afterAll(async () => {
  await server?.close();
});

test("a missing quest shows not found without retrying", async ({ page }) => {
  const replies = new Map<string, unknown>([
    ["/api/status", { stop: false }],
    ["/api/quests", []],
    ["/api/repos", []],
    ["/api/providers", []],
    ["/api/version", identityFixture()],
    ["/api/upgrade/preferences", { automaticChecks: false }],
    ["/api/health/doctor", { status: "ok", checks: [] }],
  ]);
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

  const address = server.httpServer.address();
  if (address === null || typeof address === "string") throw new Error("Missing dashboard preview address");
  await page.clock.install();
  await page.goto(`http://127.0.0.1:${address.port}/#/quests`);
  await expect(page.getByText("No quests yet")).toBeVisible();
  await page.evaluate((id) => { window.location.hash = `/quests/${id}`; }, missingId);
  await expect(page.getByRole("alert").filter({ hasText: /^not found$/ })).toBeVisible();
  await expect(page.getByText("Loading quest…")).toHaveCount(0);

  await page.clock.runFor(8_000);
  expect(detailRequests).toBe(1);
});

function questDetail(workspace: boolean): QuestDetail {
  return {
    id: "layout-quest", repoId: null, title: "Quest detail scroll containment",
    branch: workspace ? "fix/scroll" : null, slug: "layout-quest", stage: "done",
    activity: "idle", status: "done", lane: "done", needsHumanReason: null,
    worktree: workspace ? "/fixture/worktree" : null, pause: null, progress: [],
    labels: {}, facts: {}, plan: null, fixLoops: 0, costUsd: 0, createdAt: 1,
    startedAt: 1, updatedAt: 2, sessions: [], sessionId: null,
    prompt: "Task",
    pipeline: "fixture", route: null, events: [], costs: [], steps: [],
  };
}

async function mockQuests(page: Page, detail: QuestDetail, quests: QuestDetail[]) {
  const replies = new Map<string, unknown>([
    ["/api/status", { stop: false }],
    ["/api/quests", quests],
    ["/api/repos", []],
    ["/api/providers", []], ["/api/version", identityFixture()],
    ["/api/upgrade/preferences", { automaticChecks: false }],
    ["/api/health/doctor", { status: "ok", checks: [] }],
    [`/api/quests/${detail.id}`, detail],
    ["/api/quests/layout-quest/transcript", { sessions: [] }],
    ["/api/quests/layout-quest/forms", { forms: [] }],
    ["/api/quests/layout-quest/timeline", { transitions: [], costs: [] }],
    ["/api/quests/layout-quest/workdir/ranges", { ranges: [] }],
    ["/api/quests/layout-quest/workdir/changes", { available: true, vcs: false, readOnly: false }],
    ["/api/quests/layout-quest/workdir/tree", { available: true, entries: [{ name: "notes.txt", path: "notes.txt", type: "file", ignored: false }], truncated: false }],
    ["/api/quests/layout-quest/workdir/file", { path: "notes.txt", exists: true, binary: false, text: "File preview content", size: 20, truncated: false }],
  ]);
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/events") return route.fulfill({ status: 204 });
    const json = replies.get(path);
    return json === undefined ? route.fulfill({ status: 404 }) : route.fulfill({ json });
  });
  const address = server.httpServer.address();
  if (address === null || typeof address === "string") throw new Error("Missing dashboard preview address");
  return `http://127.0.0.1:${address.port}/#/quests`;
}

for (const query of ["", "Refresh"]) {
  test(`Back restores the Done lane ${query === "" ? "alone" : "with search"}`, async ({ page }) => {
    const detail = { ...questDetail(false), title: "Refresh dashboard" };
    const done = [detail, ...["Publish notes", "Update labels", "Review docs"].map((title, index) => ({ ...detail, id: `done-${index}`, title }))];
    const waiting = ["Refresh reports", "Check inbox", "Triage requests"].map(
      (title, index): QuestDetail => ({ ...detail, id: `waiting-${index}`, title, lane: "waiting" }),
    );
    const url = await mockQuests(page, detail, [...done, ...waiting]);
    await page.goto(url);
    const board = page.getByLabel("Quest board", { exact: true });
    const cards = board.locator("[data-nav-item]");
    const lane = page.getByRole("combobox", { name: "Lane" });
    const search = page.getByRole("searchbox", { name: "Search quests" });
    await expect(cards).toHaveCount(7);
    await expect(lane).toHaveText("All");
    await search.fill(query);
    await expect(cards).toHaveCount(query === "" ? 7 : 2);
    await lane.click();
    await page.getByRole("option", { name: "Done", exact: true }).click();
    const titles = query === "" ? done.map((quest) => quest.title) : [detail.title];
    await expect(cards).toHaveCount(titles.length);
    await board.getByRole("button", { name: /Refresh dashboard/ }).click();
    await expect(page.getByRole("heading", { name: detail.title })).toBeVisible();
    await expect(board).toHaveCount(0);
    await page.goBack();
    await expect(search).toHaveValue(query);
    await expect(lane).toHaveText("Done");
    await expect(cards).toHaveCount(titles.length);
    for (const title of titles) {
      await expect(cards.filter({ hasText: title })).toBeVisible();
    }
    await board.getByRole("button", { name: /Refresh dashboard/ }).click();
    await page.getByRole("button", { name: "Back to Kanban" }).click();
    await expect(lane).toHaveText("All");
    await expect(search).toHaveValue("");
    await expect(cards).toHaveCount(7);
  });
}

async function openDetail(page: Page, workspace: boolean) {
  const detail = {
    ...questDetail(workspace),
    prompt: Array.from({ length: 2000 }, (_, index) => `Prompt line ${index}`).join("\n\n"),
  };
  const url = await mockQuests(page, detail, [detail, ...Array.from({ length: 50 }, (_, index) => ({ ...detail, id: `board-${index}`, title: `Completed quest ${index}`, prompt: "Task" }))]);
  await page.goto(`${url}/${detail.id}`);
  await expect(page.getByRole("heading", { name: detail.title })).toBeVisible();
  await page.getByText("Details", { exact: true }).click();
  await expect(page.getByText("Prompt line 1999", { exact: true })).toBeAttached();
}

async function openSidebarFixture(page: Page) {
  const detail = questDetail(false);
  const url = await mockQuests(page, detail, [detail]);
  await page.goto(`${url}/${detail.id}`);
  await expect(page.getByRole("heading", { name: detail.title })).toBeVisible();
}

function sidebarParts(page: Page) {
  const collapse = page.getByRole("button", { name: "Collapse sidebar", exact: true });
  return {
    collapse,
    expand: page.getByRole("button", { name: "Expand sidebar", exact: true }),
    heading: collapse.locator(".."),
    header: page.locator("[data-page-header]"),
    nav: page.getByRole("navigation", { name: "Main", exact: true }),
    handle: page.getByRole("separator", { name: "Resize sidebar" }),
  };
}

test("desktop Quest Detail and board align the single-pixel sidebar and toolbar dividers", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openSidebarFixture(page);
  const { collapse, expand, heading, header, nav } = sidebarParts(page);
  for (const width of [1440, 768]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(async () => {
      const left = await heading.boundingBox();
      const right = await header.boundingBox();
      if (!left || !right) throw new Error("Both dividers must be visible");
      return { verticalOffset: left.y + left.height - right.y - right.height, junction: right.x - left.x - left.width };
    }).toEqual({ verticalOffset: 0, junction: 1 });
    await expect(heading).toHaveCSS("border-bottom-width", "1px");
    await expect(header).toHaveCSS("border-bottom-width", "1px");
  }
  await page.getByRole("link", { name: "Quests", exact: true }).click();
  await expect(page.getByRole("searchbox", { name: "Search quests" })).toBeVisible();
  await expect.poll(async () => {
    const left = await heading.boundingBox();
    const right = await header.boundingBox();
    return left && right && left.y + left.height === right.y + right.height;
  }).toBe(true);
  await collapse.click();
  await expect(nav).toBeHidden();
  await expect(header).toHaveCSS("border-bottom-width", "1px");
  await expect(header.locator(expand)).toBeVisible();
  expect((await header.boundingBox())?.x).toBe(0);
});

test("sidebar pointer and keyboard resizing clamp, preview and persist the expanded width", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openSidebarFixture(page);
  const { collapse, expand, header, nav, handle } = sidebarParts(page);
  const idleBorder = await handle.evaluate((node) => getComputedStyle(node).borderRightColor);
  await nav.getByRole("link", { name: "Quests", exact: true }).focus();
  await page.keyboard.press("Tab");
  await expect(handle).toBeFocused();
  await expect(handle).not.toHaveCSS("border-right-color", idleBorder);
  await page.keyboard.press("Home");
  await expect(handle).toHaveAttribute("aria-valuenow", "200");
  await page.keyboard.press("ArrowLeft");
  expect((await header.boundingBox())?.x).toBe(200);
  await page.keyboard.press("ArrowRight");
  expect((await header.boundingBox())?.x).toBe(216);
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowRight");
  expect((await header.boundingBox())?.x).toBe(320);

  await handle.blur();
  await handle.hover();
  await expect(handle).not.toHaveCSS("border-right-color", idleBorder);
  const box = await handle.boundingBox();
  if (!box) throw new Error("Missing resize handle");
  const y = box.y + box.height / 2;
  const x = box.x + box.width / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(10, y);
  await expect(handle).toHaveAttribute("aria-valuenow", "200");
  expect((await header.boundingBox())?.x).toBe(200);
  await page.mouse.move(700, y);
  await expect(handle).toHaveAttribute("aria-valuenow", "320");
  await page.mouse.move(x - 45, y);
  await page.mouse.up();
  await expect(handle).toHaveAttribute("aria-valuenow", "275");
  expect((await header.boundingBox())?.x).toBe(275);
  await collapse.click();
  await expect(handle).toBeHidden();
  await page.reload();
  await expect(handle).toBeHidden();
  await expand.click();
  await expect(handle).toHaveAttribute("aria-valuenow", "275");
  expect((await header.boundingBox())?.x).toBe(275);
  await page.setViewportSize({ width: 768, height: 900 });
  await handle.press("End");
  await expect(handle).toHaveAttribute("aria-valuetext", "320 pixels");
  expect((await header.boundingBox())?.width).toBe(448);
});

test("narrow Quest Detail keeps the horizontal navigation and never exposes a resize handle", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openSidebarFixture(page);
  const { collapse, expand, heading, header, nav, handle } = sidebarParts(page);
  await expect(nav).toHaveCSS("flex-direction", "row");
  await expect(heading).toHaveCSS("border-bottom-width", "0px");
  await expect(handle).toBeHidden();
  expect((await header.boundingBox())?.width).toBe(390);
  await collapse.click();
  await expect(nav).toBeHidden();
  await expand.click();
  await expect(nav).toBeVisible();
  await expect(handle).toBeHidden();
});

for (const viewport of [{ width: 1440, height: 900 }, { width: 1024, height: 700 }, { width: 390, height: 700 }]) {
  for (const workspace of [false, true]) {
    test(`quest content owns scrolling at ${viewport.width}×${viewport.height}, workspace=${workspace}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await openDetail(page, workspace);
      const sizes = await page.evaluate(() => ({
        document: document.documentElement.scrollHeight,
        viewport: innerHeight,
        main: document.getElementById("main")?.getBoundingClientRect().bottom ?? Infinity,
      }));
      expect(sizes.document, JSON.stringify(sizes)).toBeLessThanOrEqual(sizes.viewport + 1);
      expect(sizes.main).toBeLessThanOrEqual(sizes.viewport + 1);
      const content = page.getByRole("region", { name: "Quest content", exact: true });
      await expect(content).toBeVisible();
      expect(await content.evaluate((element) => element.scrollHeight - element.clientHeight)).toBeGreaterThan(1000);
      await content.focus();
      await expect(content).toBeFocused();
      await page.keyboard.press("End");
      await expect.poll(() => content.evaluate((element) => element.scrollTop)).toBeGreaterThan(100);
      await expect(page.getByRole("button", { name: "Back to Kanban" })).toBeInViewport();
      expect(await page.evaluate(() => scrollY)).toBe(0);
      if (workspace) {
        await page.getByRole("button", { name: "notes.txt", exact: true }).click();
        const file = page.getByRole("region", { name: "File pane", exact: true });
        await expect(file).toBeInViewport();
        await expect(file.getByText("File preview content")).toBeVisible();
        await page.getByRole("separator", { name: "Resize file pane" }).focus();
        await page.keyboard.press("End");
        expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(viewport.height + 1);
        await page.getByRole("button", { name: "Close file pane" }).click();
        await page.getByRole("button", { name: "Hide file explorer" }).click();
        await expect(page.getByRole("complementary", { name: "File explorer" })).toHaveCount(0);
        await page.getByRole("button", { name: "Show file explorer" }).click();
        await expect(page.getByRole("complementary", { name: "File explorer" })).toBeInViewport();
      }
      await page.getByRole("button", { name: "Back to Kanban" }).click();
      await expect(page.getByRole("heading", { name: "Quests", exact: true })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollHeight > innerHeight)).toBe(true);
    });
  }
}
