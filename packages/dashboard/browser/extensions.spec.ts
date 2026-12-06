import { expect, test, type Page } from "playwright/test";
import { preview, type PreviewServer } from "vite";
import type { PackView } from "../src/api";
import { identityFixture } from "../src/upgrade-fixtures";

function localPack(id: string, version: string): PackView {
  return {
    id, version, tier: "user", status: "active", enabled: true, description: "", config: {}, configSchema: null,
    provides: { skills: [id] }, requires: { packs: {}, sources: {}, env: [], bins: [], integrations: [] },
    problems: [], warnings: [], permissions: { network: [], workspace: "none", repo: false, secrets: [] },
    arise: ">=1.0.0", origin: "user", source: `/local/${id}`, commit: null, hash: null, explicit: true, dependencies: {},
  };
}

const selected = localPack("sample/alpha", "1.2.3");
const unrelated = localPack("sample/beta", "2.0.0");
const selectedRemoval = `/api/packs/${selected.id}?scope=user`;
let server: PreviewServer;

test.beforeAll(async () => {
  server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
});
test.afterAll(async () => {
  await server?.close();
});
test.use({ reducedMotion: "reduce" });

async function openExtensions(page: Page) {
  const removals: string[] = [];
  let packs = [selected, unrelated];
  const replies = new Map<string, unknown>([
    ["/api/status", { stop: false }],
    ["/api/repos", []],
    ["/api/providers", []],
    ["/api/version", identityFixture()],
    ["/api/upgrade/preferences", { automaticChecks: false }],
    ["/api/integrations", { items: [] }],
  ]);
  await page.route("**/api/**", async (route) => {
    const { pathname, search } = new URL(route.request().url());
    if (route.request().method() === "DELETE") {
      const removal = `${pathname}${search}`;
      removals.push(removal);
      if (removal !== selectedRemoval) return route.fulfill({ status: 404 });
      packs = packs.filter((pack) => pack.id !== selected.id);
      return route.fulfill({ json: { ok: true, removed: [selected.id], reloadProblems: [] } });
    }
    if (pathname === "/api/events") return route.fulfill({ status: 204 });
    if (pathname === "/api/packs") return route.fulfill({ json: { packs, problems: [] } });
    const json = replies.get(pathname);
    return json === undefined ? route.fulfill({ status: 404 }) : route.fulfill({ json });
  });
  const address = server.httpServer.address();
  if (address === null || typeof address === "string") throw new Error("Missing dashboard preview address");
  await page.goto(`http://127.0.0.1:${address.port}/#/extensions`);
  return removals;
}

for (const viewport of [{ width: 1440, height: 900 }, { width: 1024, height: 700 }, { width: 390, height: 844 }]) {
  test.describe(`Extensions at ${viewport.width}×${viewport.height}`, () => {
    test.use({ viewport });

    test("keyboard removal requires confirmation and affects only the selected pack", async ({ page }) => {
      const removals = await openExtensions(page);
      const selectedName = `${selected.id}@${selected.version}`;
      const selectedCard = page.getByRole("listitem").filter({ hasText: selectedName });
      const unrelatedCard = page.getByRole("listitem").filter({ hasText: `${unrelated.id}@${unrelated.version}` });
      await expect(unrelatedCard).toBeVisible();
      const trigger = selectedCard.getByRole("button", { name: "Remove", exact: true });
      await trigger.focus();
      await page.keyboard.press("Enter");

      const dialog = page.getByRole("dialog", { name: `Remove ${selectedName}?` });
      const cancel = dialog.getByRole("button", { name: "Cancel" });
      await expect(dialog).toBeVisible({ timeout: 5000 });
      await expect(dialog).toContainText(/uninstalled.*contributions.*unavailable in the user scope/);
      await expect(dialog).toContainText("Unused dependencies installed automatically may also be removed.");
      await expect(cancel).toBeFocused();
      expect(removals).toEqual([]);

      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(trigger).toBeFocused();
      await expect(selectedCard).toBeVisible();
      await expect(unrelatedCard).toBeVisible();
      expect(removals).toEqual([]);

      await page.keyboard.press("Enter");
      await expect(cancel).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(dialog.getByRole("button", { name: "Remove pack" })).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(selectedCard).toHaveCount(0);
      await expect(unrelatedCard).toBeVisible();
      await expect(dialog).toBeHidden();
      expect(removals).toEqual([selectedRemoval]);
    });
  });
}
