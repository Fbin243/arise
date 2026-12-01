import { describe, expect, it } from "bun:test";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { commandFor, createScriptRunner } from "./script-runner.js";

function script(name: string, body: string, mode = 0o755): string {
  const dir = mkdtempSync(join(tmpdir(), "arise-script-"));
  const path = join(dir, name);
  writeFileSync(path, body);
  chmodSync(path, mode);
  return path;
}

const run = createScriptRunner(() => ({ ...process.env, ARISE_HOME: mkdtempSync(join(tmpdir(), "arise-script-home-")) }));
const base = { args: [], cwd: tmpdir(), env: {}, input: "", timeoutSec: 10 };

describe("script runner", () => {
  it("pipes stdin, passes args and env and captures stdout and stderr", async () => {
    const path = script("a.sh", '#!/bin/sh\ncat\necho "arg=$1 env=$FOO" >&2\n');
    const r = await run.run({ ...base, path, args: ["x"], env: { FOO: "bar" }, input: '{"protocol":1}' });
    expect(r).toEqual({ exitCode: 0, stdout: '{"protocol":1}', stderr: "arg=x env=bar\n", timedOut: false, truncated: false });
  });

  it("reports the exit code of a failing script", async () => {
    const r = await run.run({ ...base, path: script("f.sh", "#!/bin/sh\necho bad >&2\nexit 4\n") });
    expect(r).toMatchObject({ exitCode: 4, stderr: "bad\n", timedOut: false });
  });

  it("kills a script that overruns its timeout, even when a child keeps the pipe open", async () => {
    const started = Date.now();
    const r = await run.run({ ...base, path: script("s.sh", "#!/bin/sh\nsleep 30\n"), timeoutSec: 1 });
    expect(r.timedOut).toBe(true);
    expect(r.exitCode).toBeNull();
    expect(Date.now() - started).toBeLessThan(5000);
  });

  it("caps the captured output", async () => {
    const r = await run.run({ ...base, path: script("big.sh", "#!/bin/sh\nprintf '%050000d' 0\n"), maxOutputBytes: 1000 });
    expect(r).toEqual({ exitCode: 0, stdout: "0".repeat(1000), stderr: "", timedOut: false, truncated: true });
  });

  it("runs non-executable scripts through their interpreter and resolves PATH commands", async () => {
    const py = script("p.py", "import sys\nprint(sys.stdin.read().upper())\n", 0o644);
    expect(commandFor(py, ["a"])).toEqual(["python3", py, "a"]);
    const r = await run.run({ ...base, path: py, input: "hi" });
    expect(r.stdout.trim()).toBe("HI");
    const echo = await run.run({ ...base, path: "echo", args: ["ok"] });
    expect(echo.stdout.trim()).toBe("ok");
  });

  it("rejects when the command does not exist", async () => {
    await expect(run.run({ ...base, path: "definitely-not-a-command-xyz" })).rejects.toThrow();
  });
});
