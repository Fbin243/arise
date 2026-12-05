import { expect, test, type Page } from "playwright/test";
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

async function openConfig(page: Page) {
  const replies = new Map<string, unknown>([
    ["/api/status", { stop: false }],
    ["/api/quests", []],
    ["/api/repos", []],
    ["/api/providers", []],
    ["/api/version", identityFixture()],
    ["/api/upgrade/preferences", { automaticChecks: false }],
    ["/api/config", { path: "/user/config.yaml", raw: "", problems: [], exists: false }],
  ]);
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/events") return route.fulfill({ status: 204 });
    if (path.startsWith("/api/registry/entries/")) return route.fulfill({ json: { items: [] } });
    const json = replies.get(path);
    return json === undefined ? route.fulfill({ status: 404 }) : route.fulfill({ json });
  });
  const address = server.httpServer.address();
  if (address === null || typeof address === "string") throw new Error("Missing dashboard preview address");
  await page.goto(`http://127.0.0.1:${address.port}/#/config`);
  await expect(page.getByRole("heading", { level: 1, name: "Config", exact: true })).toBeVisible();
  const header = page.getByRole("banner");
  const dialog = page.getByRole("dialog", { name: "Command palette" });
  return {
    dialog,
    search: dialog.getByRole("combobox"),
    launcher: header.getByRole("button", { name: "Open command palette", exact: true }),
    models: header.getByRole("button", { name: "Models", exact: true }),
  };
}

for (const reducedMotion of ["no-preference", "reduce"] as const) {
  for (const viewport of viewports) {
    test(`Escape returns focus to the launcher at ${viewport.width}×${viewport.height} (${reducedMotion})`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.emulateMedia({ reducedMotion });
      const { dialog, search, launcher, models } = await openConfig(page);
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
  const { dialog, search, models } = await openConfig(page);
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
  const { search, launcher } = await openConfig(page);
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
