import { expect, test, type Locator, type Page } from "playwright/test";
import { preview, type PreviewServer } from "vite";
import { identityFixture, reviewFixture } from "../src/upgrade-fixtures";

let server: PreviewServer;
test.beforeAll(async () => {
  server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
});
test.afterAll(async () => {
  await server?.close();
});
test.use({ reducedMotion: "reduce" });

async function nativeFixture(page: Page, phase = "downloaded") {
  await page.addInitScript(({ phase }) => {
    const review = {
      id: "review-one", version: "1.5.21", publishedAt: "2026-12-07T00:00:00.000Z",
      notes: `${"Detailed release notes\n".repeat(2_000)}Last release note`,
      package: { size: 65_285_786, buildId: "verified-build", sha256: "a".repeat(64) },
    };
    let state = {
      protocol: 1, shellVersion: "1.5.20", target: "darwin-aarch64", phase, review,
      canReview: true, canDownload: true, canInstall: true, blocker: "",
      downloaded: phase === "downloaded" ? review.package.size : 0,
      error: phase === "error" ? "Offline backup failed. Previous app remains installed." : null,
    };
    Reflect.set(window, "__ARISE_UPDATER__", {
      protocol: 1,
      status: () => Promise.resolve(state),
      review: () => Promise.resolve(state),
      download: () => { state = { ...state, phase: "downloaded", downloaded: review.package.size }; return Promise.resolve(state); },
      cancel: () => { state = { ...state, phase: "cancelled" }; return Promise.resolve(state); },
      install: () => Promise.reject(new Error("No real installation is allowed in this fixture")),
    });
  }, { phase });
}

async function openUpdates(page: Page, native = true) {
  const identity = identityFixture();
  if (native) identity.installation = { ...identity.installation, kind: "desktop-sidecar", applyMechanism: "desktop" };
  const responses = new Map<string, unknown>([
    ["/api/status", { stop: false }], ["/api/quests", []], ["/api/repos", []], ["/api/providers", []],
    ["/api/version", identity], ["/api/upgrade/preferences", { automaticChecks: false }],
    ["/api/health/doctor", { status: "ok", checks: [] }],
    ["/api/upgrade/versions", { status: "fresh", checkedAt: Date.now(), reason: null, versions: [
      { version: "1.5.21", channel: "stable", relation: "newer", available: true, reason: null, notesUrl: "https://example.test/notes" },
    ] }],
    ["/api/upgrade/inspect", reviewFixture()],
  ]);
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/events") return route.fulfill({ status: 204 });
    const json = responses.get(path);
    return json === undefined ? route.fulfill({ status: 404 }) : route.fulfill({ json });
  });
  const address = server.httpServer.address();
  if (address === null || typeof address === "string") throw new Error("Missing preview address");
  await page.goto(`http://127.0.0.1:${address.port}/#/quests`);
  await page.getByTestId("arise-version").click();
  return page.getByRole("dialog", { name: "Arise updates" });
}

async function withinViewport(page: Page, locator: Locator) {
  const box = await locator.boundingBox();
  const viewport = page.viewportSize();
  if (!box || !viewport) throw new Error("Missing viewport geometry");
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
}

for (const theme of ["system", "light"]) {
  for (const viewport of [{ width: 1024, height: 700 }, { width: 390, height: 700 }]) {
    test(`compact native review at ${viewport.width}px in ${theme}`, async ({ page }, info) => {
      await page.setViewportSize(viewport);
      await page.addInitScript((theme) => localStorage.setItem("arise.settings", JSON.stringify({ version: 1, theme })), theme);
      await nativeFixture(page);
      const dialog = await openUpdates(page);
      await expect(dialog.getByRole("heading", { name: "Verified release 1.5.21" })).toBeVisible();
      await withinViewport(page, dialog);
      const install = dialog.getByRole("button", { name: "Install and restart" });
      await withinViewport(page, install);
      await expect(install).toBeDisabled();
      await expect(dialog.getByRole("progressbar", { name: "Desktop download" })).toHaveJSProperty("value", 65_285_786);
      expect(await dialog.locator("pre").count()).toBe(0);
      expect(await dialog.evaluate((element) => [...element.querySelectorAll("*")].filter((child) =>
        getComputedStyle(child).overflowY === "auto" && child.scrollHeight > child.clientHeight + 1).length)).toBe(0);
      await dialog.getByRole("checkbox", { name: /^Pause new quests/ }).check();
      await expect(install).toBeEnabled();
      await page.screenshot({ path: info.outputPath("upgrade-compact.png") });
      await dialog.screenshot({ path: info.outputPath("upgrade-panel.png") });
      await dialog.locator("summary").filter({ hasText: /^Release notes$/ }).click();
      const notes = dialog.getByLabel("Release notes text");
      await expect(notes).toContainText("Last release note");
      expect(await notes.evaluate((element) => element.clientHeight)).toBeLessThanOrEqual(192);
      await withinViewport(page, install);
      await dialog.getByRole("button", { name: "Close updates" }).click();
      await expect(page.getByTestId("arise-version")).toBeFocused();
    });
  }
}

test("short viewports retain reachable actions and native backup failures stay visible", async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await nativeFixture(page, "error");
  const dialog = await openUpdates(page);
  await withinViewport(page, dialog);
  await expect(dialog.getByRole("alert")).toHaveText("Offline backup failed. Previous app remains installed.");
  const download = dialog.getByRole("button", { name: "Download verified desktop package" });
  await download.scrollIntoViewIfNeeded();
  await withinViewport(page, download);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId("arise-version")).toBeFocused();
});

test("daemon review keeps backup scope accessible without filling the default view", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 700 });
  const dialog = await openUpdates(page, false);
  await dialog.getByRole("button", { name: "Upgrade", exact: true }).click();
  const review = dialog.getByRole("region", { name: "Upgrade review" });
  await expect(review.getByText("Backup estimate", { exact: true })).toBeVisible();
  await withinViewport(page, review.getByRole("button", { name: "Confirm upgrade" }));
  await expect(review.getByText("Backup: Whole home")).toHaveCount(0);
  await review.locator("summary").filter({ hasText: "Backup and recovery details" }).click();
  await expect(review.getByText("Backup: Whole home")).toBeVisible();
});

test("page search reveals deferred release notes without closing the updater", async ({ page }) => {
  await nativeFixture(page);
  const dialog = await openUpdates(page);
  await expect(dialog.locator("pre")).toHaveCount(0);
  await page.keyboard.press("Control+f");
  const search = page.getByRole("textbox", { name: "Find in page", exact: true });
  await search.fill("Last release note");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel("Release notes text")).toContainText("Last release note");
  await page.getByRole("button", { name: "Close page search" }).click();
  await expect(dialog.getByRole("button", { name: "Install and restart" })).toBeDisabled();
});

test("large interface text keeps consent and installation reachable on a narrow screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await page.addInitScript(() => localStorage.setItem("arise.settings", JSON.stringify({ version: 1, fontSize: 20 })));
  await nativeFixture(page);
  const dialog = await openUpdates(page);
  await withinViewport(page, dialog);
  await expect(dialog.locator("pre")).toHaveCount(0);
  const consent = dialog.getByRole("checkbox", { name: /^Pause new quests/ });
  await consent.check();
  const install = dialog.getByRole("button", { name: "Install and restart" });
  await install.scrollIntoViewIfNeeded();
  await withinViewport(page, install);
  await expect(install).toBeEnabled();
});
