import { expect, test } from "bun:test";
import { queryProcess } from "./process-query.js";

test("identity queries bound output and hard-kill a timed-out query without inheriting locale", () => {
  const output = "42 Wed Dec  2 09:00:00 2026\n";
  expect(
    queryProcess(123, (command, options) => {
      expect(command).toEqual(["/bin/ps", "-o", "pgid=,lstart=", "-p", "123"]);
      expect(options).toEqual({
        stdin: "ignore",
        stdout: "pipe",
        stderr: "ignore",
        timeout: 1000,
        killSignal: "SIGKILL",
        maxBuffer: 4096,
        env: { LC_ALL: "C", TZ: "UTC" },
      });
      return { exitCode: 0, stdout: new TextEncoder().encode(output) };
    }),
  ).toBe(output);
});

test("query timeouts remain distinguishable from other failures and never return partial identities", () => {
  expect(() => queryProcess(123, () => ({ exitCode: 137, stdout: new Uint8Array(), exitedDueToTimeout: true }))).toThrow(
    "process identity query timed out",
  );
  try {
    queryProcess(123, () => ({ exitCode: 137, stdout: new Uint8Array(), exitedDueToTimeout: true }));
  } catch (error) {
    expect(error).toBeInstanceOf(Error);
    expect(Reflect.get(error instanceof Error ? error : {}, "code")).toBe("ETIMEDOUT");
  }
  expect(() => queryProcess(123, () => ({ exitCode: 1, stdout: new TextEncoder().encode("partial") }))).toThrow(
    "process identity query failed",
  );
  expect(() =>
    queryProcess(123, () => {
      throw new Error("query unavailable");
    }),
  ).toThrow("query unavailable");
});

test("native process query returns this process on macOS", () => {
  if (process.platform !== "darwin") {
    expect(process.platform).not.toBe("darwin");
    return;
  }
  expect(queryProcess(process.pid)).toMatch(/^\s*\d+\s+[A-Z][a-z]{2} [A-Z][a-z]{2}\s+\d{1,2} \d{2}:\d{2}:\d{2} \d{4}\s*$/);
});
