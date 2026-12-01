import { expect, test } from "bun:test";
import { OPENCODE_UNAVAILABLE } from "@arise/adapters";
import { RuntimeRegistry } from "@arise/core";
import { FULL_RUNTIME_CAPS, type AgentRuntime } from "@arise/sdk/ports";
import { setup } from "./automation-support.js";
import { OPENCODE_HINT, runDoctor } from "./doctor.js";

function pingable(id: string, ping: () => Promise<void>): AgentRuntime {
  return { id, capabilities: FULL_RUNTIME_CAPS, async *start() {}, abort: () => Promise.resolve(), ...{ ping } };
}

async function runtimeCheck(runtimes: AgentRuntime[]) {
  const { engine } = setup({ "config.yaml": "{}\n" });
  try {
    const registry = runtimes.reduce((acc, r) => acc.register(r), new RuntimeRegistry());
    const report = await runDoctor(
      {
        store: engine.store,
        home: engine.home,
        runtimes: { store: engine.store, registry },
        config: engine.config,
        watches: engine.automation.watches,
      },
      { stopFile: "/unused/STOP", startedAt: Date.now(), exists: () => false },
    );
    return report.checks.find((c) => c.id === "runtime");
  } finally {
    engine.close();
  }
}

test("a missing opencode is a warning with an install hint, not a failure", async () => {
  const unavailable = pingable("opencode", () => Promise.reject(new Error(OPENCODE_UNAVAILABLE)));
  const found = await runtimeCheck([unavailable]);
  expect(found?.status).toBe("warn");
  expect(found?.detail).toContain(OPENCODE_HINT);
  expect(OPENCODE_HINT).toBe("install the shared arise-managed OpenCode runtime to run agent steps");
});

test("a runtime that is reachable is ok and any other probe failure still fails the check", async () => {
  expect((await runtimeCheck([pingable("opencode", () => Promise.resolve())]))?.status).toBe("ok");
  expect((await runtimeCheck([pingable("opencode", () => Promise.reject(new Error("refused")))]))?.status).toBe("fail");
  const mixed = await runtimeCheck([
    pingable("opencode", () => Promise.reject(new Error(OPENCODE_UNAVAILABLE))),
    pingable("custom", () => Promise.reject(new Error("refused"))),
  ]);
  expect(mixed?.status).toBe("fail");
  expect(mixed?.detail).toContain("custom: refused");
  expect((await runtimeCheck([]))?.status).toBe("ok");
});

test("doctor includes the actionable model validation error", async () => {
  const { engine } = setup({ "config.yaml": "{}\n", "agents/worker.yaml": "{}\n" });
  try {
    engine.reloadAll();
    const report = await runDoctor(
      {
        store: engine.store,
        home: engine.home,
        runtimes: engine.runtimeScope,
        config: engine.config,
        watches: engine.automation.watches,
      },
      { stopFile: "/unused/STOP", startedAt: Date.now(), exists: () => false },
    );
    expect(report.checks.find((check) => check.id === "registry")).toMatchObject({
      status: "warn",
      detail: expect.stringContaining("agent worker needs a model: set model in config.yaml"),
    });
  } finally {
    engine.close();
  }
});
