import { expect, test } from "bun:test";
import { setup } from "./automation-support.js";
import { runDoctor } from "./doctor.js";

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
