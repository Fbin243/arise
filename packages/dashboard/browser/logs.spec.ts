import { expect, test } from "playwright/test";
import { preview, type PreviewServer } from "vite";
import { identityFixture } from "../src/upgrade-fixtures";

let server: PreviewServer;
test.beforeAll(async () => {
  server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
});
test.afterAll(async () => {
  await server?.close();
});

test("jump stays in view when reviewing one overflowing log page on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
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
      const entries = Array.from({ length: 8 }, (_, index) => ({
        id: String(index),
        ts: 100,
        level: "info",
        msg: `Entry ${index}: ${"A long log message that wraps on mobile. ".repeat(12)}`,
        fields: {},
      }));
      return route.fulfill({ json: { entries, cursor: "7", path: "fixture.jsonl" } });
    }
    if (path === "/api/events" || path === "/api/logs/stream") return route.fulfill({ status: 204 });
    const json = replies.get(path);
    return json === undefined ? route.fulfill({ status: 404 }) : route.fulfill({ json });
  });
  const address = server.httpServer.address();
  if (address === null || typeof address === "string") throw new Error("Missing dashboard preview address");
  await page.goto(`http://127.0.0.1:${address.port}/#/logs`);

  const log = page.getByRole("log", { name: "Log entries" });
  const jump = page.getByRole("button", { name: "Jump to latest" });
  const distanceFromBottom = () => log.evaluate((element) => element.scrollHeight - element.clientHeight - element.scrollTop);
  await expect(log.locator("[data-nav-item]")).toHaveCount(8);
  await expect(page.getByRole("group", { name: "Log entries pagination" })).toHaveCount(0);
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
  await page.keyboard.press("Enter");
  await expect(log).toBeFocused();
  await expect(jump).toBeHidden();
  await expect.poll(distanceFromBottom).toBeLessThanOrEqual(1);
  expect(await page.evaluate(() => window.scrollY)).toBe(pageOffset);
});
