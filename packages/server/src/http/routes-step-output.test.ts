import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { makeFakePorts } from "@arise/core";
import { createEnv } from "../app/env.js";
import { QuestService } from "../app/quest-service.js";
import { ActivityHub } from "../infra/activity.js";
import { questRoutes } from "./routes-quests.js";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const close of cleanups.splice(0)) close();
});

function setup() {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "arise-output-api-")));
  writeFileSync(join(home, "config.yaml"), "configVersion: 1\n");
  const fake = makeFakePorts();
  const engine = new QuestService({
    dbPath: ":memory:",
    home,
    stopFile: join(home, "STOP"),
    ports: fake.ports,
    env: createEnv({}),
    runtimes: () => fake.runtimeRegistry,
  });
  const id = engine.life.createQuest(null, "test", "test");
  engine.life.machine.step(id, "s", { type: "ready" });
  engine.life.machine.step(id, "s", { type: "start" });
  const text = `${"漢🙂\n".repeat(3000)}EXACT-TAIL`;
  engine.life.machine.step(id, "s", { type: "outcome", kind: "success", detail: text });
  const file = engine.store.steps.list(id)[0]?.output_file ?? "";
  const app = new Hono().route("/api", questRoutes({ engine, activity: new ActivityHub() }));
  cleanups.push(() => {
    engine.close();
    rmSync(home, { recursive: true, force: true });
  });
  return { engine, home, id, file, text, call: (path: string) => app.request(`/api/quests/${path}`) };
}

test("reads only recorded output on demand and keeps full text out of step views", async () => {
  const t = setup();
  const response = await t.call(`${t.id}/steps/s/output?path=/etc/passwd`);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ text: t.text, reference: t.file });
  const view = t.engine.queries.steps(t.id)[0];
  expect(view?.outputFile).toEqual({ reference: t.file, chars: t.text.length });
  expect(view?.detail?.length).toBeLessThanOrEqual(4000);
  expect(JSON.stringify(t.engine.queries.detail(t.id))).not.toContain("EXACT-TAIL");
  expect((await t.call(`${t.id}/steps/unknown/output`)).status).toBe(404);
  expect((await t.call(`unknown/steps/s/output`)).status).toBe(404);
});

test("reports missing files explicitly and rejects symlink and cross-owner references", async () => {
  const t = setup();
  unlinkSync(t.file);
  const missing = await t.call(`${t.id}/steps/s/output`);
  expect(missing.status).toBe(404);
  expect(await missing.json()).toEqual({ error: "output file missing" });
  const secret = join(t.home, "secret");
  writeFileSync(secret, "SECRET");
  symlinkSync(secret, t.file);
  expect((await t.call(`${t.id}/steps/s/output`)).status).toBe(403);
  const other = t.engine.life.createQuest(null, "other", "test");
  t.engine.store.steps.project(other, "s", "success", { detail: "summary", file: t.file, chars: 9000 });
  expect((await t.call(`${other}/steps/s/output`)).status).not.toBe(200);
  t.engine.store.steps.project(t.id, "s", "success", { detail: "summary", file: secret, chars: 9000 });
  const escaped = await t.call(`${t.id}/steps/s/output`);
  expect(escaped.status).toBe(403);
  expect(await escaped.text()).not.toContain("SECRET");
});
