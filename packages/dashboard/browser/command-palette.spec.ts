import { expect, test, type Locator, type Page } from "playwright/test";
import { preview, type PreviewServer } from "vite";
import { identityFixture } from "../src/upgrade-fixtures";

const viewports = [
  { width: 1440, height: 900 },
  { width: 1024, height: 700 },
  { width: 390, height: 844 },
];

let server: PreviewServer;
test.beforeAll(async () => {
  server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
});
test.afterAll(async () => {
  await server?.close();
});

async function openDashboard(page: Page, tab = "config", heading = "Config") {
  const replies = new Map<string, unknown>([
    ["/api/status", { stop: false }],
    ["/api/quests", []],
    ["/api/repos", []],
    ["/api/providers", []],
    ["/api/version", identityFixture()],
    ["/api/upgrade/preferences", { automaticChecks: false }],
    ["/api/config", { path: "/user/config.yaml", raw: "", problems: [], exists: false }],
    ["/api/keys", []],
    ["/api/logs", { path: "/user/arise.log", entries: [], cursor: "0" }],
  ]);
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/events" || path === "/api/logs/stream") return route.fulfill({ status: 204 });
    if (path.startsWith("/api/registry/entries/")) return route.fulfill({ json: { items: [] } });
    const json = replies.get(path);
    return json === undefined ? route.fulfill({ status: 404 }) : route.fulfill({ json });
  });
  const address = server.httpServer.address();
  if (address === null || typeof address === "string") throw new Error("Missing dashboard preview address");
  await page.goto(`http://127.0.0.1:${address.port}/#/${tab}`);
  await expect(page.getByRole("heading", { level: 1, name: heading, exact: true })).toBeVisible();
  const header = page.getByRole("banner");
  const dialog = page.getByRole("dialog", { name: "Command palette" });
  return {
    dialog,
    search: dialog.getByRole("combobox"),
    launcher: header.getByRole("button", { name: "Open command palette", exact: true }),
    models: header.getByRole("button", { name: "Models", exact: true }),
  };
}

async function expectActiveLinkInStrip(nav: Locator, name: string) {
  const link = nav.getByRole("link", { name, exact: true });
  await expect(link).toHaveAttribute("aria-current", "page");
  const stripBounds = await nav.boundingBox();
  const linkBounds = await link.boundingBox();
  if (stripBounds === null || linkBounds === null) throw new Error("Missing navigation bounds");
  expect.soft(linkBounds.x, `${name} left edge`).toBeGreaterThanOrEqual(stripBounds.x - 1);
  expect.soft(linkBounds.x + linkBounds.width, `${name} right edge`).toBeLessThanOrEqual(stripBounds.x + stripBounds.width + 1);
}

for (const { tab, name } of [{ tab: "logs", name: "Logs" }, { tab: "keys", name: "Keys" }]) {
  test(`a fresh mobile ${name} route reveals its navigation link`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openDashboard(page, tab, name);
    await expect(page).toHaveURL(new RegExp(`#/${tab}$`));
    await expectActiveLinkInStrip(page.getByRole("navigation", { name: "Main" }), name);
  });

  test(`the mobile palette reveals ${name} and focuses the main content`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const { search, launcher } = await openDashboard(page, "quests", "Quests");
    const nav = page.getByRole("navigation", { name: "Main" });
    expect(await nav.evaluate((strip) => strip.scrollLeft)).toBe(0);
    await launcher.click();
    await expect(search).toBeFocused();
    await search.fill(name);
    await page.keyboard.press("Enter");
    await page.keyboard.press("Enter");
    const main = page.getByRole("main");
    await expect(page).toHaveURL(new RegExp(`#/${tab}$`));
    await expect(main.getByRole("heading", { level: 1, name, exact: true })).toBeVisible();
    await expect(main).toBeFocused();
    await expectActiveLinkInStrip(nav, name);
  });
}

for (const reducedMotion of ["no-preference", "reduce"] as const) {
  for (const viewport of viewports) {
    test(`Escape returns focus to the launcher at ${viewport.width}×${viewport.height} (${reducedMotion})`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.emulateMedia({ reducedMotion });
      const { dialog, search, launcher, models } = await openDashboard(page);
      await launcher.focus();
      await page.keyboard.press("Enter");
      await expect(search).toBeFocused();
      await page.keyboard.press("Escape");
      expect(await dialog.count()).toBe(0);
      expect(await launcher.evaluate((button) => document.activeElement === button)).toBe(true);
      await page.keyboard.press("Tab");
      await expect(models).toBeFocused();
    });
  }
}

test("shortcut dismissal and native cancellation restore the previously focused element", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const { dialog, search, models } = await openDashboard(page);
  await models.focus();
  await expect(page.getByRole("tooltip").filter({ hasText: "Models" })).toBeVisible();
  await page.keyboard.press("Control+k");
  await expect(search).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(models).toBeFocused();
  await page.keyboard.press("Control+k");
  await expect(search).toBeFocused();
  await dialog.evaluate((element) => {
    if (element instanceof HTMLDialogElement) element.requestClose();
  });
  await expect(dialog).toBeHidden();
  await expect(models).toBeFocused();
});

test("the launcher can reopen the palette during its exit transition", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.clock.install();
  const { search, launcher } = await openDashboard(page);
  await launcher.focus();
  await page.keyboard.press("Enter");
  await expect(search).toBeFocused();
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
  await page.keyboard.press("Escape");
  const retained = page.locator('dialog[aria-label="Command palette"]');
  await expect(retained).toHaveAttribute("data-state", "closed");
  expect(await retained.getAttribute("open")).toBeNull();
  await page.keyboard.press("Enter");
  await expect(search).toBeFocused();
  await expect(retained).toHaveAttribute("data-state", "open");
});
