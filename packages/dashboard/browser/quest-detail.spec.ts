import { expect, test, type Page } from "playwright/test";
import { preview, type PreviewServer } from "vite";
import { identityFixture } from "../src/upgrade-fixtures";

const missingId = "26edc94b-956b-4534-b4e7-c27dd5884ac5";
let server: PreviewServer;

test.beforeAll(async () => {
  server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
});
test.afterAll(async () => {
  await server?.close();
});

async function mockQuests(page: Page) {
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
