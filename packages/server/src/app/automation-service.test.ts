import { afterEach, expect, test } from "bun:test";
import type { ModuleSet } from "@arise/core";
import { existsSync, writeFileSync } from "node:fs";
import { ModuleHost } from "./module-host.js";
import { QuestService } from "./quest-service.js";
import { setup } from "./test-support.js";

const closers: (() => void)[] = [];
afterEach(() => {
  for (const close of closers.splice(0)) close();
});

function fixture(modules?: ModuleHost) {
  const ctx = setup();
  const engine = new QuestService({
    dbPath: ":memory:",
    ports: ctx.fake.ports,
    stopFile: ctx.engine.stopFile,
    home: ctx.home,
    env: ctx.engine.secrets,
    channels: [],
    runtimes: () => ctx.fake.runtimeRegistry,
    ...(modules === undefined ? {} : { modules }),
  });
  closers.push(
    () => ctx.engine.close(),
    () => engine.close(),
  );
  return engine;
}

test("unacknowledged channel consumers keep the maintenance drain closed until their loop exits", async () => {
  const engine = fixture();
  let acknowledge: () => void = () => undefined;
  const pending = new Promise<void>((resolve) => {
    acknowledge = resolve;
  });
  engine.extraChannels.push({
    id: "fixture",
    send: async () => undefined,
    async *receive() {
      await pending;
      yield { kind: "message", text: "late", quest: "missing" };
    },
  });
  engine.automation.reconcile(engine);
  expect(engine.maintenance.begin("op")).toBe(true);
  expect((await engine.maintenance.drain("op", 10)).drained).toBe(false);
  expect(engine.maintenance.active).toBe(true);
  acknowledge();
  expect((await engine.maintenance.drain("op", 1000)).drained).toBe(true);
  expect(engine.automation.channelReceive.has("fixture")).toBe(false);
  expect(await engine.maintenance.releaseAsync("op")).toBe(true);
});

class AcknowledgedHost extends ModuleHost {
  readonly calls: string[] = [];
  failed = false;
  override pause(): Promise<void> {
    this.calls.push("pause");
    return this.failed ? Promise.reject(new Error("stop failed")) : Promise.resolve();
  }
  override resume(_sets: ModuleSet[]): Promise<void> {
    this.calls.push("resume");
    return this.failed ? Promise.reject(new Error("resume failed")) : Promise.resolve();
  }
}

test("module stop and resume failures remain fail-closed and do not erase STOP", async () => {
  const host = new AcknowledgedHost({ builtins: [], env: () => undefined });
  const engine = fixture(host);
  host.failed = true;
  engine.maintenance.begin("op");
  expect((await engine.maintenance.drain("op", 1000)).drained).toBe(false);
  writeFileSync(engine.stopFile, "x");
  await expect(engine.maintenance.releaseAsync("op")).rejects.toThrow("resume failed");
  expect(engine.maintenance.active).toBe(true);
  expect(engine.automation.blocked).toBe(true);
  expect(() => engine.maintenance.release("op")).toThrow("releaseAsync");
  host.failed = false;
  expect(await engine.maintenance.releaseAsync("op")).toBe(true);
  expect(existsSync(engine.stopFile)).toBe(true);
  expect(host.calls).toEqual(["pause", "resume", "resume"]);
});

test("boot maintenance prevents integration reconcile until exactly one asynchronous release", async () => {
  const host = new AcknowledgedHost({ builtins: [], env: () => undefined });
  const engine = fixture(host);
  engine.maintenance.holdAtBoot("boot");
  engine.reloadAll();
  await engine.reconcileIntegrations();
  expect(host.calls).toEqual(["pause"]);
  const release = engine.maintenance.releaseAsync("boot");
  expect(engine.maintenance.releaseAsync("boot")).toBe(release);
  expect(await release).toBe(true);
  expect(host.calls).toEqual(["pause", "resume"]);
});

test("producer resume errors re-pause automation instead of reopening the maintenance gate", async () => {
  const engine = fixture();
  engine.maintenance.holdAtBoot("boot");
  engine.automation.reconcile = () => {
    throw new Error("bad config");
  };
  await expect(engine.maintenance.releaseAsync("boot")).rejects.toThrow("bad config");
  expect(engine.maintenance.active).toBe(true);
  expect(engine.automation.blocked).toBe(true);
  expect(engine.maintenance.operation).toBe("boot");
});
