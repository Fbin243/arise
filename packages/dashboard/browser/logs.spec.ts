import { expect, test, type Page } from "playwright/test";
import { preview, type PreviewServer } from "vite";
import { identityFixture } from "../src/upgrade-fixtures";

let server: PreviewServer;
test.beforeAll(async () => {
  server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
});
test.afterAll(async () => {
  await server?.close();
});

async function openLogs(page: Page, entryCount: number, pageSize: number) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript((size) => localStorage.setItem("arise.pageSize", String(size)), pageSize);
  const replies = new Map<string, unknown>([
    ["/api/status", { stop: false }],
    ["/api/quests", []],
    ["/api/repos", []],
    ["/api/providers", []],
    ["/api/version", identityFixture()],
    ["/api/upgrade/preferences", { automaticChecks: false }],
  ]);
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/logs") {
      const entries = Array.from({ length: entryCount }, (_, index) => ({
        id: String(index),
        ts: 100,
        level: "info",
        msg: index === entryCount - 1 ? "Newest entry" : `Entry ${index}: ${"A long log message that wraps on mobile. ".repeat(12)}`,
        fields: {},
      }));
      return route.fulfill({ json: { entries, cursor: String(entryCount - 1), path: "fixture.jsonl" } });
    }
    if (path === "/api/events" || path === "/api/logs/stream") return route.fulfill({ status: 204 });
    const json = replies.get(path);
    return json === undefined ? route.fulfill({ status: 404 }) : route.fulfill({ json });
  });
  const address = server.httpServer.address();
  if (address === null || typeof address === "string") throw new Error("Missing dashboard preview address");
  await page.goto(`http://127.0.0.1:${address.port}/#/logs`);
}

for (const { label, entryCount, pageSize, visibleCount, pagerCount } of [
  { label: "one overflowing page", entryCount: 8, pageSize: 10, visibleCount: 8, pagerCount: 0 },
  { label: "the newest of multiple overflowing pages", entryCount: 49, pageSize: 25, visibleCount: 24, pagerCount: 1 },
]) {
  test(`jump stays in view when reviewing ${label} on mobile`, async ({ page }) => {
    await openLogs(page, entryCount, pageSize);
    const log = page.getByRole("log", { name: "Log entries" });
    const jump = page.getByRole("button", { name: "Jump to latest" });
    const distanceFromBottom = () => log.evaluate((element) => element.scrollHeight - element.clientHeight - element.scrollTop);
    const rows = log.locator("[data-nav-item]");
    await expect(rows).toHaveCount(visibleCount);
    await expect(rows.last()).toHaveAttribute("data-nav-item", `file-${entryCount - 1}`);
    await expect(page.getByRole("group", { name: "Log entries pagination" })).toHaveCount(pagerCount);
    await expect.poll(distanceFromBottom).toBeLessThanOrEqual(1);
    await expect(jump).toBeHidden();

    const pageOffset = await page.evaluate(() => window.scrollY);
    const bounds = await log.boundingBox();
    if (!bounds) throw new Error("Missing log viewport bounds");
    await log.evaluate((element) => element.focus({ preventScroll: true }));
    await page.mouse.move(bounds.x + 20, bounds.y + 20);
    await page.mouse.wheel(0, -200);
    await expect.poll(distanceFromBottom).toBeGreaterThan(1);
    await expect(jump).toBeInViewport({ ratio: 1 });
    await expect(log.getByRole("button", { name: "Jump to latest" })).toHaveCount(0);
    expect(await page.evaluate(() => window.scrollY)).toBe(pageOffset);

    await page.keyboard.press("Tab");
    await expect(jump).toBeFocused();
    expect(await page.evaluate(() => window.scrollY)).toBe(pageOffset);
    await page.keyboard.press("Enter");
    await expect(log).toBeFocused();
    await expect(jump).toBeHidden();
    await expect.poll(distanceFromBottom).toBeLessThanOrEqual(1);
    await expect(rows.last()).toHaveAttribute("data-nav-item", `file-${entryCount - 1}`);
    await expect(rows.last()).toBeInViewport({ ratio: 1 });
  });
}
