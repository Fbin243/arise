import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { startDaemon } from "@arise/server";
import { chromium, type Page } from "playwright";

const questId = "facts-example";
const initialFacts = { "qa.null": null, items: 1 };

async function freePort() {
  const listener = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response(null) });
  const port = listener.port;
  await listener.stop(true);
  return String(port);
}

async function assertFactsFlow(page: Page, base: string, token: string) {
  const headers = { Authorization: `Bearer ${token}` };
  const questPath = `/api/quests/${questId}`;
  const quest = async () => {
    const response = await fetch(`${base}${questPath}`, { headers });
    expect(response.status).toBe(200);
    return (await response.json()) as { facts: Record<string, unknown>; events: { kind: string; detail: string }[] };
  };
  const edits = (events: Awaited<ReturnType<typeof quest>>["events"]) =>
    events.filter(({ kind }) => kind === "facts_edit").map(({ detail }) => detail);
  expect((await quest()).facts).toEqual(initialFacts);

  const login = await fetch(`${base}/api/dashboard/login`, { method: "POST", headers });
  expect(login.status).toBe(200);
  const body: unknown = await login.json();
  if (typeof body !== "object" || body === null || !("path" in body) || typeof body.path !== "string") {
    throw new Error("Missing dashboard login path");
  }
  await page.goto(`${base}${body.path}`);
  await page.goto(`${base}/#/quests/${questId}`);

  const panel = page.locator("details").filter({ has: page.getByText("Facts", { exact: true }) });
  const editor = panel.getByRole("form", { name: "Facts editor" });
  const field = editor.locator('[contenteditable="true"][aria-label="Quest facts as JSON"]');
  const open = async () => {
    await panel.getByRole("button", { name: "Edit", exact: true }).click();
    if (!(await panel.evaluate((element) => element.hasAttribute("open")))) {
      await panel.getByText("Facts", { exact: true }).click();
    }
    await field.waitFor();
    return (await field.locator(".cm-line").allTextContents()).join("\n");
  };
  const save = async () => {
    await editor.getByRole("button", { name: "Save", exact: true }).click();
    await editor.waitFor({ state: "hidden" });
  };

  const initialText = await open();
  expect(JSON.parse(initialText)).toEqual(initialFacts);
  await field.fill(initialText.replace('"items": 1', '"items": 2'));
  await save();
  const first = await quest();
  expect(first.facts).toEqual({ "qa.null": null, items: 2 });
  expect(edits(first.events)).toEqual(["items"]);

  await page.reload();
  const updatedText = await open();
  expect(JSON.parse(updatedText)).toEqual(first.facts);
  await field.fill(updatedText.replace(/,\n\s*"qa\.null": null/, ""));
  await save();
  const second = await quest();
  expect(second.facts).toEqual({ items: 2 });
  expect(edits(second.events)).toEqual(["items", "-qa.null"]);
}

test("the Dashboard preserves explicit null facts and deletes omitted facts", async () => {
  const home = await mkdtemp(join(tmpdir(), "arise-facts-browser-"));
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
      const { store } = daemon.service;
      store.quests.insert({
        id: questId,
        repoId: null,
        title: "Edit quest facts",
        prompt: "Edit quest facts",
        pipeline: "fixture",
        at: Date.now(),
      });
      for (const [key, value] of Object.entries(initialFacts)) store.facts.set(questId, key, value);
      const browser = await chromium.launch();
      try {
        const page = await browser.newPage({ reducedMotion: "reduce" });
        page.setDefaultTimeout(5000);
        await assertFactsFlow(page, `http://127.0.0.1:${port}`, token);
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
