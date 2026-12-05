import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { startDaemon } from "@arise/server";
import { chromium, type Page } from "playwright";

async function freePort() {
  const listener = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response(null) });
  const port = listener.port;
  await listener.stop(true);
  return String(port);
}

async function assertStopFlow(page: Page, base: string, token: string) {
  const headers = { Authorization: `Bearer ${token}` };
  const statusIs = async (stop: boolean) => {
    const response = await fetch(`${base}/api/status`, { headers });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ stop });
  };
  await statusIs(false);
  const login = await fetch(`${base}/api/dashboard/login`, { method: "POST", headers });
  expect(login.status).toBe(200);
  const body: unknown = await login.json();
  if (typeof body !== "object" || body === null || !("path" in body) || typeof body.path !== "string") {
    throw new Error("Missing dashboard login path");
  }
  await page.goto(`${base}${body.path}`);

  const actions: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() === "POST" && (path === "/api/stop" || path === "/api/resume")) actions.push(path);
  });
  const header = page.locator("header[data-page-header]");
  await header
    .getByRole("button", { name: "Health checks", exact: true })
    .and(page.locator('[aria-description^="System Online"]'))
    .waitFor();
  const stopAll = header.getByRole("button", { name: "Stop all", exact: true });
  const resume = header.getByRole("button", { name: "Resume", exact: true });
  const dialog = page.getByRole("dialog", { name: "Stop all projects?" });
  const open = async () => {
    await stopAll.click();
    await dialog.waitFor();
    await dialog.getByText("Global STOP affects work across every project on this daemon, regardless of the selected project.").waitFor();
    await dialog.getByText("Resume clears global STOP.").waitFor();
    await statusIs(false);
    expect(actions).toEqual([]);
  };
  await open();
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  await statusIs(false);
  expect(actions).toEqual([]);

  await open();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await statusIs(false);
  expect(actions).toEqual([]);

  await open();
  await dialog.getByRole("button", { name: "Stop all", exact: true }).click();
  await resume.waitFor();
  await statusIs(true);
  expect(actions).toEqual(["/api/stop"]);

  await resume.click();
  await stopAll.waitFor();
  await statusIs(false);
  expect(actions).toEqual(["/api/stop", "/api/resume"]);
}

test("the shared header confirms global STOP and resumes in one click", async () => {
  const home = await mkdtemp(join(tmpdir(), "arise-stop-browser-"));
  const token = crypto.randomUUID();
  try {
    const port = await freePort();
    const daemon = await startDaemon({
      HOME: home,
      PATH: join(home, "empty"),
      ARISE_HOME: home,
      ARISE_HOST: "127.0.0.1",
      ARISE_PORT: port,
      ARISE_WEBHOOK_PORT: "0",
      ARISE_LOG_LEVEL: "silent",
      ARISE_DASHBOARD_DIR: fileURLToPath(new URL("../packages/dashboard/dist", import.meta.url)),
      ARISE_API_TOKEN: token,
      GITHUB_TOKEN: "test",
    });
    try {
      const browser = await chromium.launch();
      try {
        const page = await browser.newPage({ reducedMotion: "reduce" });
        page.setDefaultTimeout(5000);
        await assertStopFlow(page, `http://127.0.0.1:${port}`, token);
        expect(daemon.service.stopFile).toBe(join(home, "STOP"));
      } finally {
        await browser.close();
      }
    } finally {
      await daemon.stop();
    }
  } finally {
    await rm(home, { recursive: true, force: true });
  }
}, 60_000);
