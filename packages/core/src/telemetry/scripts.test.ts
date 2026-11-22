import { expect, test } from "bun:test";
import { instrumentScripts } from "./scripts.js";
import { captureTelemetry } from "./test-support.js";

test("instrumented script runs get a script.exec span and a debug line inside the caller's scope", async () => {
  const cap = captureTelemetry();
  const port = instrumentScripts(
    { run: () => Promise.resolve({ exitCode: 0, stdout: "", stderr: "", timedOut: false, truncated: false }) },
    cap.telemetry,
  );
  await cap.telemetry.within({ quest_id: "q9", step_id: "s" }, () =>
    port.run({ path: "/x.sh", args: [], cwd: "/", env: {}, input: "", timeoutSec: 1 }),
  );
  expect(cap.spans[0]).toMatchObject({
    name: "script.exec",
    attributes: { "script.path": "/x.sh", "script.exit_code": 0, "script.timed_out": false },
  });
  expect(cap.lines[0]).toMatchObject({ message: "script executed", bindings: { quest_id: "q9", step_id: "s" } });
});
