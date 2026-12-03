import { afterEach, expect, test } from "bun:test";
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { makeFakePorts } from "@arise/core";
import type { ScriptRunResult } from "@arise/sdk/ports";
import { createEnv } from "../../app/env.js";
import { QuestService } from "../../app/quest-service.js";
import { manifestText, runGit, writeTree } from "../test-support.js";
import { E2E_TIMEOUT_MS, IntegrationTasks, RepositoryFixtures, closeIntegrationTests } from "./integration-support.js";

const engines: QuestService[] = [];
const tasks = new IntegrationTasks();
const catalogs: RepositoryFixtures[] = [];

afterEach(async () => {
  await closeIntegrationTests(engines, tasks);
  for (const catalog of catalogs.splice(0)) catalog.close();
}, E2E_TIMEOUT_MS);

test(
  "identical read-only repository snapshots are reused without sharing writable installation state",
  () =>
    tasks.run(async () => {
      const catalog = new RepositoryFixtures();
      catalogs.push(catalog);
      const repository = [{ files: { "arise-pack.yaml": manifestText() }, tag: "v1" }];
      catalog.define("first", { "acme/hello": repository });
      catalog.define("second", { "acme/hello": repository });
      await catalog.seed("first", ["github:acme/hello@v1"]);
      const first = catalog.fixture("first");
      const second = catalog.fixture("first");
      const remote = join(first.base, "acme/hello.git");
      expect(realpathSync(remote)).toBe(realpathSync(join(catalog.base("second"), "acme/hello.git")));
      expect(runGit(remote, "rev-parse", "--is-bare-repository")).toBe("true");
      expect(first.home).not.toBe(second.home);
      expect(first.manager).not.toBe(second.manager);
      expect(readFileSync(join(first.home, "packs.lock"), "utf8")).toBe(readFileSync(join(second.home, "packs.lock"), "utf8"));
      writeTree(first.home, { "config.yaml": "configVersion: 1\nmodel: test/first\n" });
      writeTree(second.home, { "config.yaml": "configVersion: 1\nmodel: test/second\n" });
      expect(readFileSync(join(first.home, "config.yaml"), "utf8")).toBe("configVersion: 1\nmodel: test/first\n");
      expect(readFileSync(join(second.home, "config.yaml"), "utf8")).toBe("configVersion: 1\nmodel: test/second\n");
    }),
  E2E_TIMEOUT_MS,
);

test("teardown aborts active work and waits for its body and dispatcher before closing the store", async () => {
  const catalog = new RepositoryFixtures();
  catalogs.push(catalog);
  const f = catalog.fixture("shutdown");
  writeTree(f.home, {
    "config.yaml": "configVersion: 1\n",
    "pipelines/hold.yaml": "steps:\n  - id: held\n    uses: script\n    with: { run: scripts/held.py }\n",
  });
  const fake = makeFakePorts();
  const entered = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<ScriptRunResult>();
  const observations: string[] = [];
  const engine = new QuestService({
    dbPath: ":memory:",
    home: f.home,
    stopFile: join(f.root, "STOP"),
    env: createEnv({}),
    runtimes: () => fake.runtimeRegistry,
    ports: {
      ...fake.ports,
      script: {
        async run(args) {
          const signal = args.signal;
          if (signal === undefined) throw new Error("expected a cancellable step");
          const abort = () => {
            observations.push("aborted");
            finish.resolve({ exitCode: 1, stdout: "", stderr: "cancelled", timedOut: false, truncated: false });
          };
          signal.addEventListener("abort", abort, { once: true });
          entered.resolve();
          try {
            return await finish.promise;
          } finally {
            signal.removeEventListener("abort", abort);
            observations.push("script settled");
          }
        },
      },
    },
  });
  engines.push(engine);
  const body = tasks.run(async () => {
    const id = await engine.commands.start(null, "hold", { pipeline: "hold" });
    await engine.config.base.dispatcher.idle();
    expect(engine.store.quests.must(id).terminated).toBe(1);
    expect(engine.config.base.dispatcher.busy(id)).toBe(false);
    observations.push("body settled with store open");
  });
  await entered.promise;
  await closeIntegrationTests(engines, tasks);
  await body;
  expect(observations).toEqual(["aborted", "script settled", "body settled with store open"]);
  expect(engines).toEqual([]);
  expect(() => engine.store.quests.all()).toThrow("closed database");
});
