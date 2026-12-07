import { expect, test } from "bun:test";
import { probeCommand, queryProcess } from "./process-query.js";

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

test("bounded probes ignore output, hard-kill on timeout and report only success", () => {
  const seen: unknown[] = [];
  expect(
    probeCommand(["/bin/df", "-l", "/"], 5000, (command, options) => {
      seen.push(command, options);
      return { exitCode: 0 };
    }),
  ).toBe(true);
  expect(seen).toEqual([
    ["/bin/df", "-l", "/"],
    { stdin: "ignore", stdout: "ignore", stderr: "ignore", timeout: 5000, killSignal: "SIGKILL" },
  ]);
  expect(probeCommand(["x"], 10, () => ({ exitCode: null }))).toBe(false);
  expect(probeCommand(["x"], 10, () => ({ exitCode: 1 }))).toBe(false);
  expect(probeCommand(["/usr/bin/true"], 5000)).toBe(true);
  for (const timeout of [0, -1, 0.5, 60_001]) expect(() => probeCommand(["x"], timeout)).toThrow("invalid probe timeout");
});
