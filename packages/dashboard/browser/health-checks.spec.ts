import { expect, test, type Locator, type Page } from "playwright/test";
import { preview, type PreviewServer } from "vite";
import type { DoctorReport } from "../src/api";
import { identityFixture } from "../src/upgrade-fixtures";

const mobile = { width: 390, height: 844 };
const desktop = { width: 1440, height: 900 };
const compactDesktop = { width: 1024, height: 700 };
const doctor: DoctorReport = {
  at: 1,
  status: "fail",
  checks: [
    { id: "daemon", label: "Daemon", status: "ok", detail: "Daemon is healthy" },
    { id: "registry", label: "Registries", status: "warn", detail: "A config entry needs attention" },
    { id: "runtime", label: "Runtime", status: "fail", detail: "Runtime is unavailable" },
  ],
};
const healthy: DoctorReport = {
  at: Date.UTC(2025, 0, 1, 12),
  status: "ok",
  checks: [{ id: "daemon", label: "Daemon", status: "ok", detail: "Initial daemon check" }],
};
const recovered: DoctorReport = {
  ...healthy,
  at: Date.UTC(2025, 0, 1, 13),
  checks: [{ id: "daemon", label: "Daemon", status: "ok", detail: "Fresh daemon check" }],
};

let server: PreviewServer;
test.beforeAll(async () => {
  server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
});
test.afterAll(async () => {
  await server?.close();
});
test.use({ reducedMotion: "reduce" });

async function openPage(page: Page, area: "quests" | "config", report = doctor) {
  const replies = new Map<string, unknown>([
    ["/api/status", { stop: false }],
    ["/api/quests", []],
    ["/api/repos", []],
    ["/api/providers", []],
    ["/api/version", identityFixture()],
    ["/api/upgrade/preferences", { automaticChecks: false }],
    ["/api/health/doctor", report],
    ["/api/config", { path: "/user/config.yaml", raw: "", problems: [], exists: false }],
  ]);
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/events") return route.fulfill({ status: 204 });
    const json = replies.get(path);
    return json === undefined ? route.fulfill({ status: 404 }) : route.fulfill({ json });
  });
  return visitDashboard(page, area);
}

async function visitDashboard(page: Page, area: "quests" | "config") {
  const address = server.httpServer.address();
  if (address === null || typeof address === "string") throw new Error("Missing dashboard preview address");
  await page.goto(`http://127.0.0.1:${address.port}/#/${area}`);
  await expect(page.getByRole("heading", { level: 1, name: new RegExp(`^${area}$`, "i") })).toBeVisible();
  return page.getByRole("banner");
}

function healthButton(header: Locator) {
  return header.getByRole("button", { name: "Health checks", exact: true });
}

async function expectMobileTrigger(header: Locator) {
  const trigger = header.locator("button[aria-label]").filter({ hasText: /^(Health checks|System )/ });
  await expect(trigger).toBeVisible();
  await expect(trigger).toHaveAccessibleName("Health checks");
  const label = trigger.getByText("Health checks", { exact: true });
  await expect(label).toBeVisible();
  expect((await label.boundingBox())?.width).toBeGreaterThan(1);
}

async function expectDoctor(page: Page) {
  const dialog = page.getByRole("dialog", { name: "Health checks" });
  await expect(dialog).toBeFocused();
  const rows = dialog.getByRole("list", { name: "All health checks" }).getByRole("listitem");
  await expect(rows).toHaveCount(doctor.checks.length);
  for (const check of doctor.checks) {
    const row = rows.filter({ has: page.getByText(check.label, { exact: true }) });
    await expect(row.getByText(check.status, { exact: true })).toBeVisible();
    await expect(row.getByText(check.detail, { exact: true })).toBeVisible();
  }
  return dialog;
}

async function expectMobileBounds(header: Locator, trigger: Locator, dialog: Locator) {
  const project = await header.getByRole("combobox", { name: "Project" }).boundingBox();
  const button = await trigger.boundingBox();
  const panel = await dialog.boundingBox();
  if (project === null || button === null || panel === null) throw new Error("Missing health panel geometry");
  expect(button.y).toBeGreaterThanOrEqual(project.y + project.height);
  expect(panel.y).toBeGreaterThan(button.y + button.height);
  expect(panel.x).toBeGreaterThanOrEqual(0);
  expect(panel.x + panel.width).toBeLessThanOrEqual(mobile.width);
  expect(panel.y + panel.height).toBeLessThanOrEqual(mobile.height);
}

test.describe("mobile health checks", () => {
  test.use({ viewport: mobile, isMobile: true, hasTouch: true });

  test("Quests exposes diagnostics to Tab and Enter and restores focus on Escape", async ({ page }) => {
    const header = await openPage(page, "quests");
    await expectMobileTrigger(header);
    const trigger = healthButton(header);
    await header.getByTestId("arise-version").focus();
    await page.keyboard.press("Tab");
    await expect(trigger).toBeFocused();
    await page.keyboard.press("Enter");
    const dialog = await expectDoctor(page);
    await expectMobileBounds(header, trigger, dialog);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test("Config opens diagnostics by touch and supports Close and outside dismissal", async ({ page }) => {
    const header = await openPage(page, "config");
    await expectMobileTrigger(header);
    const trigger = healthButton(header);
    await trigger.tap();
    const dialog = await expectDoctor(page);
    await expectMobileBounds(header, trigger, dialog);
    await dialog.getByRole("button", { name: "Close Doctor" }).tap();
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
    await trigger.tap();
    await expect(dialog).toBeVisible();
    const project = header.getByRole("combobox", { name: "Project" });
    await project.tap();
    await expect(project).toHaveAttribute("aria-expanded", "true");
    await expect(dialog).toBeHidden();
  });
});

test("desktop uses the same diagnostics and can re-check them", async ({ page }) => {
  await page.setViewportSize(desktop);
  const header = await openPage(page, "config");
  const trigger = healthButton(header);
  await expect(trigger).toBeVisible();
  await trigger.click();
  const dialog = await expectDoctor(page);
  const [response] = await Promise.all([
    page.waitForResponse((reply) => new URL(reply.url()).pathname === "/api/health/doctor"),
    dialog.getByRole("button", { name: "Re-check" }).click(),
  ]);
  expect(response.ok()).toBe(true);
});

for (const viewport of [desktop, compactDesktop]) {
  test.describe(`Doctor keyboard focus at ${viewport.width}×${viewport.height}`, () => {
    test.use({ viewport, colorScheme: "dark" });

    test("wraps Tab in both directions and returns focus on Escape", async ({ page }) => {
      const trigger = healthButton(await openPage(page, "quests"));
      await trigger.focus();
      await page.keyboard.press("Enter");
      const dialog = await expectDoctor(page);
      const recheck = dialog.getByRole("button", { name: "Re-check" });
      const close = dialog.getByRole("button", { name: "Close Doctor" });
      await expect(recheck).toBeEnabled();

      await page.keyboard.press("Tab");
      await expect(recheck).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(close).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(recheck).toBeFocused();
      await page.keyboard.press("Shift+Tab");
      await expect(close).toBeFocused();
      await page.keyboard.press("Shift+Tab");
      await expect(recheck).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(trigger).toBeFocused();
    });

    test("includes an overflowing diagnostic in the Tab loop and lets End scroll it", async ({ page }) => {
      const detail = Array.from({ length: 80 }, (_, index) => `Registry problem ${index + 1}`).join("\n");
      const header = await openPage(page, "quests", {
        ...doctor,
        checks: doctor.checks.map((check) => check.id === "registry" ? { ...check, detail } : check),
      });
      const trigger = healthButton(header);
      await trigger.focus();
      await page.keyboard.press("Enter");
      const dialog = page.getByRole("dialog", { name: "Health checks" });
      await expect(dialog).toBeFocused();
      const diagnostic = dialog.getByText(/Registry problem 80/);
      const recheck = dialog.getByRole("button", { name: "Re-check" });
      const close = dialog.getByRole("button", { name: "Close Doctor" });
      await expect(diagnostic).toBeVisible();
      expect(await diagnostic.evaluate((element) => element.scrollHeight - element.clientHeight)).toBeGreaterThan(0);

      await page.keyboard.press("Tab");
      await expect(recheck).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(close).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(diagnostic).toBeFocused();
      await page.keyboard.press("End");
      await expect.poll(() => diagnostic.evaluate((element) => element.scrollHeight - element.clientHeight - element.scrollTop)).toBeLessThanOrEqual(1);

      await page.keyboard.press("Tab");
      await expect(recheck).toBeFocused();
      await page.keyboard.press("Shift+Tab");
      await expect(diagnostic).toBeFocused();
      await page.keyboard.press("Shift+Tab");
      await expect(close).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(trigger).toBeFocused();
    });
  });
}

async function openHealthyDoctor(page: Page) {
  const header = await openPage(page, "config", healthy);
  const trigger = healthButton(header);
  await expect(trigger).toHaveAccessibleDescription("System Online");
  await expect(trigger).toHaveAttribute("data-tone", "success");
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Health checks" });
  await expect(dialog.getByText("Initial daemon check")).toBeVisible();
  return { trigger, dialog };
}

for (const viewport of [desktop, compactDesktop]) {
  test(`browser disconnect and automatic recovery at ${viewport.width}×${viewport.height}`, async ({ page, context }) => {
    await page.setViewportSize(viewport);
    const { trigger, dialog } = await openHealthyDoctor(page);
    const checked = await dialog.getByText(/^checked /).innerText();
    const statusReply = Promise.withResolvers<void>();
    const doctorReply = Promise.withResolvers<void>();
    await page.route("**/api/status", async (route) => {
      await statusReply.promise;
      await route.fulfill({ json: { stop: false } });
    });
    await page.route("**/api/health/doctor", async (route) => {
      await doctorReply.promise;
      await route.fulfill({ json: recovered });
    });
    try {
      await context.setOffline(true);
      await expect(trigger).toHaveAccessibleDescription("System Offline");
      await expect(trigger).not.toHaveAttribute("data-tone", "success");
      await dialog.getByRole("button", { name: "Re-check" }).click();
      await expect(dialog.getByRole("status")).toHaveText("Could not re-check: the browser is offline");
      const stale = dialog.getByText(/^Last successful check · Stale/);
      await expect(stale).toContainText(checked);
      await expect(dialog.getByText("Initial daemon check")).toBeVisible();
      await expect(dialog.getByText("ok", { exact: true })).toHaveCount(1);
      await context.setOffline(false);
      await expect(trigger).toHaveAccessibleDescription("System Unavailable");
      await expect(stale).toBeVisible();
      statusReply.resolve();
      await expect(trigger).toHaveAccessibleDescription("System Online");
      await expect(stale).toBeVisible();
      doctorReply.resolve();
      await expect(dialog.getByText("Fresh daemon check")).toBeVisible();
      await expect(stale).toBeHidden();
      await expect(dialog.getByText(/^checked /)).not.toHaveText(checked);
      await expect(dialog.getByRole("status")).toBeEmpty();
    } finally {
      statusReply.resolve();
      doctorReply.resolve();
    }
  });
}

test("a failed Doctor request stales the report even when status is healthy", async ({ page }) => {
  const { trigger, dialog } = await openHealthyDoctor(page);
  await page.route("**/api/health/doctor", (route) => route.fulfill({ status: 503, json: { error: "Doctor is unavailable" } }));
  await dialog.getByRole("button", { name: "Re-check" }).click();
  await expect(dialog.getByRole("status")).toContainText("Doctor is unavailable");
  await expect(trigger).toHaveAccessibleDescription("System Online");
  await expect(trigger).toHaveAttribute("data-tone", "neutral");
  await expect(dialog.getByText(/^Last successful check · Stale/)).toBeVisible();
});

test("reconnect uses the fresh Doctor response when it arrives before status recovers", async ({ page, context }) => {
  const { trigger, dialog } = await openHealthyDoctor(page);
  const statusReply = Promise.withResolvers<void>();
  const extraDoctorReply = Promise.withResolvers<void>();
  let statusDown = true;
  let doctorRequests = 0;
  await page.route("**/api/status", async (route) => {
    if (statusDown) return route.fulfill({ status: 503 });
    await statusReply.promise;
    return route.fulfill({ json: { stop: false } });
  });
  await page.route("**/api/health/doctor", async (route) => {
    doctorRequests++;
    if (doctorRequests > 1) await extraDoctorReply.promise;
    return route.fulfill({ json: recovered });
  });
  try {
    await expect(trigger).toHaveAccessibleDescription("System Unavailable", { timeout: 10_000 });
    await context.setOffline(true);
    await expect(trigger).toHaveAccessibleDescription("System Offline");
    statusDown = false;
    await context.setOffline(false);
    const stale = dialog.getByText(/^Last successful check · Stale/);
    await expect(dialog.getByText("Fresh daemon check")).toBeVisible();
    await expect(stale).toBeVisible();
    await expect(trigger).toHaveAccessibleDescription("System Unavailable");
    statusReply.resolve();
    await expect(trigger).toHaveAccessibleDescription("System Online");
    await expect(stale).toBeHidden();
    await expect(trigger).toHaveAttribute("data-tone", "success");
    await expect(dialog.getByRole("button", { name: "Re-check" })).toBeEnabled();
    expect(doctorRequests).toBe(1);
  } finally {
    statusReply.resolve();
    extraDoctorReply.resolve();
  }
});

test("status polling recovers from daemon failures without a browser reconnect", async ({ page }) => {
  const { trigger, dialog } = await openHealthyDoctor(page);
  let daemonDown = true;
  const doctorReply = Promise.withResolvers<void>();
  await page.route("**/api/status", (route) => daemonDown
    ? route.fulfill({ status: 503 })
    : route.fulfill({ json: { stop: true } }));
  await page.route("**/api/health/doctor", async (route) => {
    if (daemonDown) return route.fulfill({ status: 503, json: { error: "Doctor is unavailable" } });
    await doctorReply.promise;
    return route.fulfill({ json: recovered });
  });
  try {
    await expect(trigger).toHaveAccessibleDescription("System Unavailable", { timeout: 10_000 });
    expect(await page.evaluate(() => navigator.onLine)).toBe(true);
    const stale = dialog.getByText(/^Last successful check · Stale/);
    await expect(stale).toBeVisible();
    await dialog.getByRole("button", { name: "Re-check" }).click();
    await expect(dialog.getByRole("status")).toContainText("Doctor is unavailable");
    daemonDown = false;
    await expect(trigger).toHaveAccessibleDescription("System Halted", { timeout: 10_000 });
    await expect(stale).toBeVisible();
    doctorReply.resolve();
    await expect(dialog.getByText("Fresh daemon check")).toBeVisible();
    await expect(stale).toBeHidden();
    await expect(dialog.getByRole("status")).toBeEmpty();
  } finally {
    doctorReply.resolve();
  }
});
