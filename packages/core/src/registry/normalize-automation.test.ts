import { expect, test } from "bun:test";
import { normalizeAction, normalizeAgent, normalizeChannel, normalizeWebhook } from "./normalize-automation.js";

test("normalizes access, channel run→send and webhook payloadMap", () => {
  expect(normalizeAgent({ model: "p/m", access: "read-only" }).raw).toMatchObject({ permissions: { workspace: "read" } });
  expect(normalizeChannel({ run: "send.py" }).raw).toMatchObject({ send: "send.py" });
  const hook = normalizeWebhook({ actions: [{ emit: "custom.x", payloadMap: { n: "payload.n" } }] });
  expect(JSON.stringify(hook.raw)).toContain("event.emit");
  expect(JSON.stringify(hook.raw)).not.toContain("payloadMap");
  expect(normalizeWebhook({ verify: { provider: "pack.hooks" }, secret: "HOOK" }).raw["verify"]).toMatchObject({
    provider: "pack.hooks",
    secret: "HOOK",
  });
  expect(normalizeAction({ run: "a.sh", timeoutSec: 9 }).raw["timeout"]).toBe("9s");
  expect(() => normalizeChannel({ send: "s.py", env: { TOKEN: "literal" } })).toThrow("env values");
});
