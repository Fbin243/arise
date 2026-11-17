import { describe, expect, it } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AriseHost, NotifyEvent, Plugin } from "@arise/core";
import { PluginManager } from "./plugins.js";

function fakeHost(env: Record<string, string>): AriseHost {
  const unused = (): Promise<string> => Promise.resolve("");
  return {
    quest: unused,
    status: unused,
    show: unused,
    logs: unused,
    repos: unused,
    act: unused,
    say: unused,
    worktrees: unused,
    switchWorktree: () => Promise.resolve({ text: "", needsConfirm: false }),
    stopAll: unused,
    resume: unused,
    locale: "en",
    kinds: { registerStep: () => undefined, registerWatcher: () => undefined },
    accounts: {
      models: () => Promise.resolve([]),
      providers: () => Promise.resolve([]),
      connectKey: () => Promise.resolve(),
      startOauth: () => Promise.resolve({ attemptId: "", url: "", instructions: "", needsCode: false }),
      oauthStatus: () => Promise.resolve({ status: "pending" }),
      completeOauth: () => Promise.resolve(),
      modelSettings: () => [],
      setModel: unused,
      resetModels: () => "",
    },
    env: (name) => env[name],
    log: { info: () => undefined, warn: () => undefined },
    timeline: () => "",
    onQuestChange: () => () => undefined,
    working: () => false,
    workingQuests: () => [],
    activity: () => [],
    onActivity: () => () => undefined,
  };
}

function recordingPlugin(events: string[], notified: NotifyEvent[]): Plugin {
  return {
    name: "rec",
    requiredEnv: ["REC_TOKEN"],
    start() {
      events.push("start");
      return Promise.resolve({
        notifier: {
          notify: (e) => {
            notified.push(e);
            return Promise.resolve();
          },
        },
        stop: () => {
          events.push("stop");
          return Promise.resolve();
        },
      });
    },
  };
}

describe("plugin manager", () => {
  it("attaches, routes notifications and detaches", async () => {
    const events: string[] = [];
    const notified: NotifyEvent[] = [];
    const dir = mkdtempSync(join(tmpdir(), "arise-plug-"));
    const manager = new PluginManager([recordingPlugin(events, notified)], fakeHost({ REC_TOKEN: "x" }), join(dir, "config.yaml"));
    await manager.startEnabled();
    expect(manager.list()[0]?.running).toBe(true);
    await manager.notifier.notify({ questId: "q", kind: "info", text: "hi" });
    expect(notified).toHaveLength(1);
    const off = await manager.disable("rec");
    expect(off.running).toBe(false);
    expect(events).toEqual(["start", "stop"]);
    await manager.notifier.notify({ questId: "q", kind: "info", text: "again" });
    expect(notified).toHaveLength(1);
    const restarted = new PluginManager([recordingPlugin(events, notified)], fakeHost({ REC_TOKEN: "x" }), join(dir, "config.yaml"));
    await restarted.startEnabled();
    expect(restarted.list()[0]?.running).toBe(false);
    expect((await restarted.enable("rec")).running).toBe(true);
  });

  it("reports missing env without throwing", async () => {
    const dir = mkdtempSync(join(tmpdir(), "arise-plug-"));
    const manager = new PluginManager([recordingPlugin([], [])], fakeHost({}), join(dir, "config.yaml"));
    const status = await manager.enable("rec");
    expect(status.running).toBe(false);
    expect(status.error).toContain("REC_TOKEN");
    await expect(manager.enable("nope")).rejects.toThrow("unknown plugin");
  });
});
