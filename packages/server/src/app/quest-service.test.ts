import { expect, test } from "bun:test";
import { setup } from "./test-support.js";

test("connecting a repository registers it once and tells every listener", async () => {
  const { engine, dir } = setup();
  const seen: string[] = [];
  const off = engine.onRepoAdded((added) => {
    seen.push(added);
  });
  const path = `${dir}/second`;
  Bun.spawnSync(["git", "init", "-q", path]);
  const rt = await engine.connectRepo(path);
  expect(engine.config.repoByPath(path)).toBe(rt);
  expect(seen).toEqual([path]);
  off();
  await engine.connectRepo(path);
  expect(seen).toEqual([path]);
});

test("adoptRepo refuses non repositories and reuses a known one", async () => {
  const { engine, rt, repo } = setup();
  expect(await engine.adoptRepo(repo)).toBe(rt.id);
  await expect(engine.adoptRepo("relative/path")).rejects.toThrow("not a git repository");
});

test("secrets are shared with the executors through the service", () => {
  const { engine } = setup();
  engine.secrets.set("ARISE_TEST_SECRET", "s3");
  expect(engine.env("ARISE_TEST_SECRET")).toBe("s3");
  engine.secrets.set("ARISE_TEST_SECRET", null);
  expect(engine.env("ARISE_TEST_SECRET")).toBeUndefined();
});

test("reloading reconciles automation and reports no problems for a valid home", () => {
  const { engine } = setup();
  expect(engine.reloadAll()).toEqual([]);
  expect(engine.agentRuntimes().list().length).toBeGreaterThan(0);
});

test("the job loop starts once, pumps on its own and stops", async () => {
  const { engine } = setup();
  engine.automation.startTimers();
  engine.automation.startTimers();
  engine.automation.pump();
  engine.automation.stopTimers();
  engine.automation.stopTimers();
  await engine.recover();
  expect(engine.recovery.latest()).toBeUndefined();
  engine.close();
});

test("the service exposes its cron, watch and query parts", () => {
  const { engine } = setup();
  expect(engine.automation.cron).toBeDefined();
  expect(engine.automation.watches).toBeDefined();
  expect(engine.queries.list()).toEqual([]);
});
