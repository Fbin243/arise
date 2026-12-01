import { expect, test } from "bun:test";
import { OPENCODE_INSTALL_COMMAND, runtimeNotice } from "./runtime-notice";

const check = (id: string, status: "ok" | "warn" | "fail", detail = "d") => ({ id, label: id, status, detail });

test("the notice appears when the runtime check warns and carries the install command", () => {
  const notice = runtimeNotice({
    checks: [check("database", "ok"), check("runtime", "warn", "opencode runtime unavailable; install the shared arise-managed OpenCode runtime")],
  });
  expect(notice?.title).toBe("Install the shared arise agent runtime");
  expect(notice?.detail).toContain("install the shared arise-managed OpenCode runtime");
  expect(notice?.command).toBe(OPENCODE_INSTALL_COMMAND);
  expect(notice?.link).toBe("https://github.com/Fbin243/arise/blob/main/docs/setup.md#opencode-runtime");
  expect(notice?.command).toBe("bun run runtime:install");
});

test("no notice when the runtime is fine, failing for another reason, or not yet reported", () => {
  expect(runtimeNotice({ checks: [check("runtime", "ok")] })).toBeUndefined();
  expect(runtimeNotice({ checks: [check("runtime", "fail")] })).toBeUndefined();
  expect(runtimeNotice({ checks: [check("disk", "warn")] })).toBeUndefined();
  expect(runtimeNotice({ checks: [] })).toBeUndefined();
  expect(runtimeNotice(undefined)).toBeUndefined();
});
