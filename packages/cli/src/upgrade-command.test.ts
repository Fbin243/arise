import { afterEach, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCommand } from "citty";
import { AriseApi } from "./api.js";
import { upgradeCommand } from "./upgrade-command.js";

afterEach(() => {
  process.exitCode = 0;
});

function fixture() {
  const calls: { path: string; method: string; body: unknown }[] = [];
  const api = new AriseApi({
    baseUrl: "http://127.0.0.1:7777",
    fetchImpl: async (url, init) => {
      const path = new URL(String(url)).pathname;
      calls.push({ path, method: init?.method ?? "GET", body: typeof init?.body === "string" ? JSON.parse(init.body) : null });
      if (path === "/api/version") {
        return Response.json({ productVersion: "1.0.0", bootId: "boot", buildId: "build", upgradeProtocolVersion: 1 });
      }
      return Response.json({ ok: true, operationId: "op1", reused: true });
    },
  });
  const dir = mkdtempSync(join(tmpdir(), "arise-upgrade-cli-"));
  const log = spyOn(console, "log").mockImplementation(() => undefined);
  return {
    calls,
    command: upgradeCommand(api),
    input(value: unknown) {
      const path = join(dir, `${crypto.randomUUID()}.json`);
      writeFileSync(path, JSON.stringify(value));
      return path;
    },
    close() {
      log.mockRestore();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

test("exact-body CLI apply uses native input unchanged and makes no automatic retry", async () => {
  const f = fixture();
  const body = { inspectionToken: "token", confirm: "digest", idempotencyKey: "same-key" };
  try {
    await runCommand(f.command, { rawArgs: ["apply", "--input", f.input(body)] });
    expect(f.calls).toEqual([
      { path: "/api/version", method: "GET", body: null },
      { path: "/api/upgrade/apply", method: "POST", body },
    ]);
    await expect(runCommand(f.command, { rawArgs: ["apply", "--input", f.input({ ...body, force: true })] })).rejects.toThrow();
    expect(f.calls).toHaveLength(2);
  } finally {
    f.close();
  }
});
