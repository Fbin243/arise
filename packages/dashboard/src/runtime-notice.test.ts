import { expect, test } from "bun:test";
import { OPENCODE_INSTALL_COMMAND, runtimeNotice } from "./runtime-notice";

const check = (id: string, status: "ok" | "warn" | "fail", detail = "d") => ({ id, label: id, status, detail });

test("the notice appears when the runtime check warns and carries the install command", () => {
  const notice = runtimeNotice({
    checks: [check("database", "ok"), check("runtime", "warn", "opencode runtime unavailable; install opencode to run agent steps")],
  });
  expect(notice?.title).toBe("Install opencode to run agents");
  expect(notice?.detail).toContain("install opencode to run agent steps");
  expect(notice?.command).toBe(OPENCODE_INSTALL_COMMAND);
  expect(notice?.link).toBe("https://opencode.ai");
});

test("no notice when the runtime is fine, failing for another reason, or not yet reported", () => {
  expect(runtimeNotice({ checks: [check("runtime", "ok")] })).toBeUndefined();
  expect(runtimeNotice({ checks: [check("runtime", "fail")] })).toBeUndefined();
  expect(runtimeNotice({ checks: [check("disk", "warn")] })).toBeUndefined();
  expect(runtimeNotice({ checks: [] })).toBeUndefined();
  expect(runtimeNotice(undefined)).toBeUndefined();
});
