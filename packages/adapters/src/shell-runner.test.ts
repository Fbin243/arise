import { expect, test } from "bun:test";
import { createShellRunner } from "./shell-runner.js";

const command = (source: string) => `${JSON.stringify(process.execPath)} -e ${JSON.stringify(source)}`;

test("timeouts remain explicit when passing log tails are truncated or summarized", async () => {
  for (const summarize of [undefined, async () => "all visible tests passed"]) {
    const runner = createShellRunner({ timeoutMs: 500, ...(summarize === undefined ? {} : { summarize }) });
    const result = await runner.run(process.cwd(), [
      { name: "test", run: command('process.stdout.write("passing test\\n".repeat(1000)); setInterval(() => {}, 1000)'), serial: false },
      { name: "never", run: "true", serial: false },
    ]);
    expect(result.ok).toBe(false);
    expect(result.results).toEqual([{ name: "test", ok: false }]);
    expect(result.summary).toContain("test (timed out after 500 ms");
    expect(result.summary).not.toContain("exit undefined");
  }
});

test("signal termination remains explicit even when the log summarizer drops the failure heading", async () => {
  const result = await createShellRunner({ summarize: async () => "no assertion failures" }).run(process.cwd(), [
    { name: "terminated", run: "kill -TERM $$", serial: false },
  ]);
  expect(result.ok).toBe(false);
  expect(result.summary).toContain("signal SIGTERM");
  expect(result.summary).not.toContain("exit undefined");
});

test("command deadlines override the default without granting later commands the longer budget", async () => {
  const run = command("await Bun.sleep(250)");
  const result = await createShellRunner({ timeoutMs: 100 }).run(process.cwd(), [
    { name: "longer", run, serial: false, timeoutMs: 2000 },
    { name: "default", run, serial: false },
  ]);
  expect(result.results).toEqual([
    { name: "longer", ok: true },
    { name: "default", ok: false },
  ]);
  expect(result.summary).toContain("default (timed out after 100 ms");
});
