import { expect, test } from "bun:test";
import { ActionRegistry, STEP_WATCH, buildSet, candidateOf } from "@arise/core";
import { API_VERSION, defineWatcher, z } from "@arise/sdk";
import { watchOptions } from "./schedule-options.js";
import { setup } from "./test-support.js";

const YAML_WATCHER = "then: { uses: script, with: { run: poll.sh } }\nschedule: every 60s\nparams: [{ name: target, default: test }]\n";

test("daemon-owned step watches are active without a registered definition", () => {
  const { engine } = setup();
  try {
    const instance = engine.automation.watches.add({ watcherId: STEP_WATCH, params: {}, origin: "agent", everyMs: 60_000 }).instance;
    expect(watchOptions(engine).active({ ...instance, watcherId: "missing" })).toBe(false);
    expect(watchOptions(engine).active(instance)).toBe(true);
  } finally {
    engine.close();
  }
});

test("YAML activation follows enabled state across reloads", async () => {
  const { engine, app } = setup({}, undefined, { "cron/poll.yaml": YAML_WATCHER });
  try {
    const instance = engine.automation.watches.add({ watcherId: "poll", params: {}, origin: "user", everyMs: 60_000 }).instance;
    const options = watchOptions(engine);
    expect(options.active(instance)).toBe(true);
    const disabled = await app.request("/api/cron/poll", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enabled: false }),
    });
    expect(disabled.status).toBe(200);
    expect(options.active(instance)).toBe(false);
    engine.reloadAll();
    expect(options.active(instance)).toBe(false);
  } finally {
    engine.close();
  }
});

test("registered module watchers remain active without YAML", () => {
  const { engine } = setup();
  try {
    const set = buildSet(
      [
        candidateOf({
          id: "fixture",
          apiVersion: API_VERSION,
          watchers: [
            defineWatcher({
              id: "fixture.poll",
              options: z.object({}),
              run: () => Promise.resolve({ events: [], state: {} }),
            }),
          ],
        }),
      ],
      {},
      () => undefined,
    );
    engine.config.baseActions = new ActionRegistry(set);
    const instance = engine.automation.watches.add({ watcherId: "fixture.poll", params: {}, origin: "user", everyMs: 60_000 }).instance;
    expect(watchOptions(engine).active(instance)).toBe(true);
  } finally {
    engine.close();
  }
});
