import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { startDaemon } from "@arise/server";
import { chromium, type Locator, type Page } from "playwright";

const title = "Quest workspace fixture";
const fileText = "A real file served from the temporary worktree.";
const pipeline = "scroll-fixture";

async function seedRepo(home: string) {
  const repo = join(home, "repo");
  await mkdir(repo);
  await writeFile(join(repo, "readme.txt"), `${fileText}\n`);
  const git = (args: string[]) => {
    const result = Bun.spawnSync(["git", ...args], { cwd: repo, env: { HOME: home, GIT_CONFIG_NOSYSTEM: "1" } });
    if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  };
  git(["init", "-q", "-b", "main"]);
  git(["add", "readme.txt"]);
  git(["-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", "commit", "-qm", "fixture"]);
  return repo;
}

type Api = (path: string, method?: string, body?: object) => Promise<unknown>;

function apiFor(base: string, token: string): Api {
  return async (path, method = "GET", body) => {
    const response = await fetch(`${base}${path}`, {
      method,
      body: JSON.stringify(body),
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    });
    if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
    return response.json();
  };
}

async function seedQuest(api: Api, repo: string) {
  await api("/api/repos", "POST", { path: repo });
  await api(`/api/pipelines/${pipeline}?scope=user`, "PUT", {
    value: { steps: [{ id: "hold", uses: "approval", with: { message: "Wait for approval without running an agent." } }] },
  });
  const quest = await api("/api/requests", "POST", { repo: "repo", pipeline, source: "fixture", text: title });
  if (typeof quest !== "object" || quest === null || !("id" in quest) || typeof quest.id !== "string") {
    throw new Error("Missing fixture quest id");
  }
  const path = `/api/quests/${quest.id}`;
  const deadline = Date.now() + 5000;
  do {
    const detail = await api(path);
    if (typeof detail === "object" && detail !== null && "status" in detail && detail.status === "awaiting_approval") {
      expect(detail).toMatchObject({ worktree: expect.any(String), sessions: [] });
      expect(await api(`${path}/workdir/file?path=readme.txt`)).toMatchObject({ exists: true, text: `${fileText}\n` });
      return quest.id;
    }
    await Bun.sleep(50);
  } while (Date.now() < deadline);
  throw new Error("Fixture quest did not reach approval");
}

async function openQuest(page: Page, base: string, api: Api, questId: string) {
  await page.route(`${base}/api/quests/${questId}/transcript`, (route) =>
    route.fulfill({
      json: {
        sessions: [
          {
            sessionId: "fixture-transcript",
            agent: "fixture",
            title: "Workspace transcript",
            created: 1,
            cost: 0,
            entries: Array.from({ length: 2000 }, (_, index) => ({
              kind: "text",
              ts: index + 1,
              text: `Transcript entry ${index + 1}`,
              truncated: false,
            })),
          },
        ],
      },
    }),
  );
  const login = await api("/api/dashboard/login", "POST");
  if (typeof login !== "object" || login === null || !("path" in login) || typeof login.path !== "string") {
    throw new Error("Missing dashboard login path");
  }
  await page.goto(`${base}${login.path}`);
  await page.waitForURL((url) => url.pathname === "/");
  await page.goto(`${base}/#/quests/${questId}`);
  await page.getByRole("heading", { name: title }).waitFor();
  await page.locator("[data-log-session] summary").click();
  await page.getByText("Transcript entry 2000", { exact: true }).waitFor({ state: "attached" });
}

function viewportBounds(locator: Locator) {
  return locator.evaluate((element) => {
    const { top, bottom } = element.getBoundingClientRect();
    return { top, bottom };
  });
}

async function assertDesktop(page: Page, height: number) {
  const viewport = await page.locator("html").evaluate((root) => ({
    scroll: root.scrollHeight,
    client: root.clientHeight,
    top: root.scrollTop,
  }));
  expect(viewport).toEqual({ scroll: height, client: height, top: 0 });
  for (const locator of [
    page.locator("[data-page-header]"),
    page.getByRole("button", { name: "Back to Kanban" }),
    page
      .getByRole("region", { name: "Quest detail" })
      .locator("header")
      .filter({ has: page.getByRole("heading", { name: title }) }),
    page.locator(".quest-workspace"),
  ]) {
    const { top, bottom } = await viewportBounds(locator);
    expect(top).toBeGreaterThanOrEqual(0);
    expect(bottom).toBeGreaterThan(top);
    expect(bottom).toBeLessThanOrEqual(height);
  }
}

async function scrollQuestToBottom(page: Page) {
  const scrolled = await page.locator(".workspace-quest").evaluate((pane) => {
    pane.scrollTop = 0;
    pane.scrollTop = pane.scrollHeight;
    return { top: pane.scrollTop, max: pane.scrollHeight - pane.clientHeight, documentTop: pane.ownerDocument.documentElement.scrollTop };
  });
  expect(scrolled.max).toBeGreaterThan(0);
  expect(Math.abs(scrolled.top - scrolled.max)).toBeLessThanOrEqual(1);
  expect(scrolled.documentTop).toBe(0);
}

async function openAndResizeFile(page: Page) {
  await page.getByRole("button", { name: "All files", exact: true }).click();
  await page.getByRole("button", { name: "readme.txt", exact: true }).click();
  await page.getByRole("button", { name: "File", exact: true }).click();
  await page.locator("[data-workspace-file] .log-block").filter({ hasText: fileText }).waitFor();
  const width = (pane: string) => page.locator(`[data-workspace-${pane}]`).evaluate((element) => element.getBoundingClientRect().width);
  const file = await width("file");
  const explorer = await width("explorer");
  for (const [name, key] of [
    ["Resize file pane", "ArrowRight"],
    ["Resize file explorer", "ArrowLeft"],
  ] as const) {
    const handle = page.getByRole("separator", { name });
    expect(await handle.getAttribute("aria-orientation")).toBe("vertical");
    await handle.press(key);
    await handle.press(key);
  }
  expect(await width("file")).toBeLessThan(file);
  expect(await width("explorer")).toBeGreaterThan(explorer);
}

async function assertStacked(page: Page) {
  const workspace = page.locator(".quest-workspace");
  const direction = () => workspace.evaluate((element) => element.ownerDocument.defaultView?.getComputedStyle(element).flexDirection);
  await page.setViewportSize({ width: 1100, height: 720 });
  expect(await direction()).toBe("row");
  await assertDesktop(page, 720);
  await page.setViewportSize({ width: 1099, height: 720 });
  expect(await direction()).toBe("column");
  await page.setViewportSize({ width: 900, height: 720 });
  expect(await direction()).toBe("column");
  const scrolled = await page.locator("html").evaluate((root) => {
    root.scrollTop = root.scrollHeight;
    return { top: root.scrollTop, max: root.scrollHeight - root.clientHeight };
  });
  expect(scrolled.max).toBeGreaterThan(0);
  expect(Math.abs(scrolled.top - scrolled.max)).toBeLessThanOrEqual(1);
  expect((await viewportBounds(page.locator("[data-workspace-explorer]"))).bottom).toBeLessThanOrEqual(720);

  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByRole("button", { name: "Back to Kanban" }).click();
  await workspace.waitFor({ state: "detached" });
  expect(await page.locator("main").evaluate((element) => element.ownerDocument.defaultView?.getComputedStyle(element).display)).toBe(
    "block",
  );
}

async function checkWorkspace(base: string, api: Api, questId: string) {
  const browser = await chromium.launch();
  try {
    for (const viewport of [
      { width: 1440, height: 900 },
      { width: 1280, height: 720 },
    ]) {
      const page = await browser.newPage({ viewport, reducedMotion: "reduce" });
      try {
        page.setDefaultTimeout(5000);
        await openQuest(page, base, api, questId);
        await assertDesktop(page, viewport.height);
        await scrollQuestToBottom(page);
        await openAndResizeFile(page);
        await assertDesktop(page, viewport.height);
        await scrollQuestToBottom(page);
        if (viewport.width === 1280) await assertStacked(page);
      } finally {
        await page.close();
      }
    }
  } finally {
    await browser.close();
  }
}

test("the built quest workspace keeps desktop scrolling in the quest pane and stacks at 900px", async () => {
  const root = await mkdtemp(join(tmpdir(), "arise-workspace-browser-"));
  const home = join(root, "home");
  const token = crypto.randomUUID();
  try {
    const repo = await seedRepo(root);
    const listener = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response(null) });
    const port = listener.port;
    await listener.stop(true);
    const daemon = await startDaemon({
      HOME: root,
      ARISE_HOME: home,
      ARISE_HOST: "127.0.0.1",
      ARISE_PORT: String(port),
      ARISE_WEBHOOK_PORT: "0",
      ARISE_TUNNEL: "none",
      ARISE_LOG_LEVEL: "silent",
      ARISE_API_TOKEN: token,
      ARISE_DASHBOARD_DIR: fileURLToPath(new URL("../packages/dashboard/dist", import.meta.url)),
    });
    try {
      const base = `http://127.0.0.1:${port}`;
      const api = apiFor(base, token);
      expect(await api("/api/health")).toMatchObject({ ok: true });
      await checkWorkspace(base, api, await seedQuest(api, repo));
    } finally {
      await daemon.stop();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 60_000);
