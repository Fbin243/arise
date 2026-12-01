import { afterEach, describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { setup } from "../app/test-support.js";
import { producerControl } from "./producers.js";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const close of cleanups.splice(0)) close();
});

function fixture(maintenance: boolean) {
  const ctx = setup();
  cleanups.push(() => {
    ctx.engine.close();
    rmSync(ctx.dir, { recursive: true, force: true });
  });
  const calls: string[] = [];
  const service = ctx.engine;
  if (maintenance) service.maintenance.holdAtBoot("op1");
  const realResume = service.automation.resumeAsync.bind(service.automation);
  service.automation.resumeAsync = async (app) => {
    calls.push("resume");
    await realResume(app);
  };
  service.recover = () => {
    calls.push("recover");
    return Promise.resolve();
  };
  service.reconcileIntegrations = () => {
    calls.push("integrations");
    return Promise.resolve();
  };
  service.automation.cron.start = () => {
    calls.push("cron");
  };
  service.automation.watches.start = () => {
    calls.push("watches");
  };
  service.automation.startTimers = () => {
    calls.push("timers");
  };
  const control = producerControl({
    service,
    boot: maintenance ? { operation: "op1", nonce: "fixture-nonce" } : undefined,
    watchdog: {
      start: () => {
        calls.push("watchdog");
      },
      stop: () => {
        calls.push("stop-watchdog");
      },
    },
  });
  return { service, calls, control };
}

describe("boot producer activation", () => {
  test("maintenance boot starts nothing until commit and concurrent activation starts once", async () => {
    const f = fixture(true);
    expect(f.calls).toEqual([]);
    await Promise.all([f.control.activate(), f.control.activate()]);
    expect(f.calls.filter((call) => call === "resume")).toHaveLength(1);
    expect(f.calls.filter((call) => call === "recover")).toHaveLength(1);
    expect(f.calls.filter((call) => call === "watchdog")).toHaveLength(1);
    expect(f.calls).not.toContain("integrations");
    expect(f.calls).not.toContain("cron");
    expect(f.calls).not.toContain("watches");
    expect(f.service.maintenance.phase).toBe("running");
  });

  test("normal boot keeps its existing producer order", async () => {
    const f = fixture(false);
    await f.control.activate();
    expect(f.calls).toEqual(["integrations", "recover", "cron", "watches", "timers", "watchdog"]);
    await expect(f.control.hold()).rejects.toThrow("no upgrade");
  });

  test("postcommit hold stops watchdog and acknowledges quiet maintenance", async () => {
    const f = fixture(true);
    await f.control.activate();
    await f.control.hold();
    expect(f.service.maintenance.phase).toBe("maintenance");
    expect(f.calls).toContain("stop-watchdog");
    f.service.automation.quiet = () => Promise.resolve(false);
    await expect(f.control.hold()).rejects.toThrow("did not finish");
  });

  test("lost maintenance ownership never starts recovery or watchdog", async () => {
    const f = fixture(true);
    await f.service.maintenance.releaseAsync("op1");
    f.calls.length = 0;
    await expect(f.control.activate()).rejects.toThrow("ownership was lost");
    expect(f.calls).toEqual([]);
  });
});
