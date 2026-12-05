import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "playwright/test";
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

const captions = ["390x844-header-no-health", "390x844-palette-no-doctor", "1440x900-doctor-comparison"];
const failures = ["missing", "denied", "timeout", "invalid", "redirect", "oversized", "declared-large"];
const sentinel = "fixture-github-credential-sentinel";

async function startEvidenceFixture(child: ChildProcess) {
  if (!child.stdout) throw new Error("Missing evidence fixture output stream");
  const lines = createInterface({ input: child.stdout });
  try {
    const line: unknown = await Promise.race([
      once(lines, "line").then(([value]) => value),
      once(child, "exit").then(([code]) => { throw new Error(`Evidence fixture exited (${code})`); }),
    ]);
    if (typeof line !== "string") throw new Error("Missing evidence fixture address");
    const result: unknown = JSON.parse(line);
    if (typeof result !== "object" || result === null || !("origin" in result) || !("login" in result) ||
      typeof result.origin !== "string" || typeof result.login !== "string") throw new Error("Invalid evidence fixture address");
    return { origin: result.origin, login: result.login };
  } finally {
    lines.close();
  }
}

async function connectEvidence(page: Page, address: { origin: string; login: string }) {
  const requests = new Map<string, number>();
  const errors: string[] = [];
  const imageRequests: string[] = [];
  const blobFailures: { url: string; reason: string | undefined }[] = [];
  const blobResponses: { url: string; status: number; contentType: string | undefined }[] = [];
  const questPath = "/api/quests/evidence";
  page.on("request", (request) => {
    const url = request.url();
    const evidence = request.resourceType() === "image" && (url.includes("/evidence-image?") || new URL(url).origin !== address.origin);
    if (evidence) imageRequests.push(url);
    if (evidence || url.endsWith(questPath)) requests.set(url, (requests.get(url) ?? 0) + 1);
  });
  page.on("console", (message) => errors.push(message.text()));
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("requestfailed", (request) => {
    if (request.url().startsWith("https://github.com/")) blobFailures.push({ url: request.url(), reason: request.failure()?.errorText });
  });
  page.on("response", (response) => {
    const url = response.url();
    if (url.startsWith("https://github.com/")) blobResponses.push({ url, status: response.status(), contentType: response.headers()["content-type"] });
  });
  await page.route("https://github.com/**", (route) => route.fulfill({ status: 404, contentType: "text/html", body: "Private blob fixture" }));
  await page.route("https://images.example.test/evidence.png?**", (route) => route.fulfill({ status: 404 }));
  await page.route("https://images.example.test/missing.png", (route) => route.fulfill({ status: 404 }));
  await page.route("https://images.example.test/public.png", async (route) => {
    const response = await route.fetch({ url: `${address.origin}/__fixture/public.png` });
    await route.fulfill({ response, contentType: "image/png" });
  });
  await page.route("**/api/events", (route) => route.fulfill({ status: 204 }));
  let refresh = 0;
  await page.route(`**${questPath}`, async (route) => {
    const response = await route.fetch();
    const detail: unknown = await response.json();
    if (!detail || typeof detail !== "object") throw new Error("Expected authenticated quest detail");
    await route.fulfill({ response, json: { ...detail, updatedAt: ++refresh } });
  });
  await page.clock.install();
  await page.goto(`${address.origin}${address.login}`);
  await page.evaluate(() => { window.location.hash = "/quests/evidence"; });
  const details = page.locator("summary").filter({ hasText: /^Details$/ });
  await details.click();
  await details.click();
  return { requests, errors, imageRequests, questPath, blobFailures, blobResponses };
}

async function assertImagesFit(page: Page) {
  const images = [];
  for (const caption of [...captions, "branch proof", "public image"]) {
    const image = page.getByRole("img", { name: caption, exact: true });
    await expect.poll(() => image.evaluate((node: HTMLImageElement) => node.naturalWidth)).toBeGreaterThan(0);
    const size = await image.evaluate((node: HTMLImageElement) => {
      const pane = node.closest('section[aria-label="Quest detail"]')?.getBoundingClientRect();
      const box = node.getBoundingClientRect();
      return {
        width: box.width, height: box.height, naturalWidth: node.naturalWidth, naturalHeight: node.naturalHeight,
        fits: !!pane && box.left >= pane.left && box.right <= pane.right,
        autoHeight: getComputedStyle(node).maxWidth === "100%",
      };
    });
    expect(size.width).toBeGreaterThan(0);
    expect(size.fits && size.autoHeight).toBe(true);
    expect(Math.abs(size.height - size.width * size.naturalHeight / size.naturalWidth)).toBeLessThan(1);
    images.push({ caption, ...size });
  }
  const documentSize = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth,
  }));
  expect(documentSize.scrollWidth).toBeLessThanOrEqual(documentSize.clientWidth);
  return { images, documentSize };
}

async function assertFallbacks(page: Page) {
  for (const name of failures) {
    const fallback = page.getByRole("status").filter({ hasText: `Image unavailable: ${name} proof` });
    await expect(fallback).toBeVisible({ timeout: 12_000 });
    await expect(fallback.getByRole("link")).toHaveAttribute("href", new RegExp(`/blob/[^/]+/screenshots/${name}\\.png\\?raw=true$`));
  }
  for (const name of ["unsafe", "credential", "signed", "JWT"]) {
    const fallback = page.getByRole("status").filter({ hasText: `Image unavailable: ${name} proof` });
    await expect(fallback).toBeVisible();
    await expect(fallback.getByRole("link")).toHaveCount(0);
  }
  await expect(page.getByAltText("raw html proof")).toHaveCount(0);
  const linked = page.getByRole("status").filter({ hasText: "Image unavailable: linked proof" });
  const source = linked.getByRole("link", { name: "Open original image: linked proof" });
  await expect(source).toHaveAttribute("href", "https://images.example.test/missing.png");
  expect(await source.evaluate((node) => node.parentElement?.closest("a, button"))).toBeNull();
  await expect(page.getByRole("link", { name: "Open report", exact: true })).toHaveAttribute("href", "https://reports.example.test/report");
  await expect(page.getByRole("link", { name: "public image" })).toHaveAttribute("href", "https://reports.example.test/public-report");
}

for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
  test(`quest evidence loads securely and fits at ${viewport.width}×${viewport.height}`, async ({ page }, info) => {
    await page.setViewportSize(viewport);
    const child = spawn("bun", [fileURLToPath(new URL("../../server/src/http/quest-evidence-fixture.ts", import.meta.url))], {
      stdio: ["ignore", "pipe", "inherit"],
    });
    try {
      const address = await startEvidenceFixture(child);
      const { requests, errors, imageRequests, questPath, blobFailures, blobResponses } = await connectEvidence(page, address);
      await assertFallbacks(page);
      const layout = await assertImagesFit(page);
      expect(await page.getByAltText("public image").getAttribute("src")).toBe("https://images.example.test/public.png");
      expect(await page.getByAltText(captions[0] ?? "").getAttribute("src")).toMatch(/^\/api\/quests\/evidence\/evidence-image\?source=/);
      await page.clock.runFor(46_000);
      expect(requests.get(`${address.origin}${questPath}`)).toBeGreaterThan(1);
      expect(imageRequests.some((url) => new URL(url).searchParams.has("jwt"))).toBe(false);
      expect(await page.content()).not.toContain("fixture-signed-credential");
      expect(imageRequests).toHaveLength((captions.length + 1 + failures.length) * 2 + 2);
      expect(imageRequests.every((url) => requests.get(url) === 1)).toBe(true);
      const originalRequests = imageRequests.filter((url) => url.startsWith("https://github.com/"));
      expect(originalRequests).toHaveLength(captions.length + 1 + failures.length);
      for (const url of originalRequests) {
        const blocked = blobFailures.some((entry) => entry.url === url && entry.reason === "net::ERR_BLOCKED_BY_ORB");
        const rejected = blobResponses.some((entry) => entry.url === url && entry.status === 404 && entry.contentType === "text/html");
        expect(blocked || rejected).toBe(true);
      }
      const observations = await page.request.get(`${address.origin}/__fixture/observations`);
      expect(observations.ok()).toBe(true);
      const upstream = await observations.json();
      expect(upstream.calls).toHaveLength(captions.length + 1 + failures.length);
      for (const call of upstream.calls) expect(call).toMatchObject({ authorized: true, redirect: "error", leaked: false });
      expect(JSON.stringify({ imageRequests, upstream, errors, dom: await page.content() })).not.toContain(sentinel);
      await info.attach("evidence-assertions", {
        body: JSON.stringify({
          viewport, ...layout, imagesRequested: imageRequests.length, blobFailures, blobResponses,
          upstream: upstream.calls,
        }, null, 2),
        contentType: "application/json",
      });
    } finally {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill();
        await once(child, "exit");
      }
    }
  });
}
