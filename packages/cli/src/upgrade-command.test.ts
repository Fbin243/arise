import { afterEach, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCommand } from "citty";
import { AriseApi } from "./api.js";
import { registerLocalApproval, runOutput } from "./output.js";
import { upgradeCommand } from "./upgrade-command.js";

afterEach(() => {
  registerLocalApproval();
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

test("upgrade CLI inspection, apply and cancellation fail closed before HTTP, including JSON", async () => {
  const f = fixture();
  try {
    const body = { inspectionToken: "token", confirm: "digest", idempotencyKey: "same-key" };
    for (const rawArgs of [
      ["inspect", "--input", f.input({ preview: true })],
      ["apply", "--input", f.input(body)],
      ["cancel", "op1"],
    ]) {
      await expect(runCommand(f.command, { rawArgs })).rejects.toMatchObject({ code: "CONFIRMATION_REQUIRED" });
    }
    registerLocalApproval(async () => true);
    await runOutput(true, () => runCommand(f.command, { rawArgs: ["apply", "--input", f.input(body)] }));
    expect(process.exitCode).toBe(1);
    expect(f.calls).toEqual([]);
  } finally {
    f.close();
  }
});

test("upgrade discovery is read-only and bypasses approval in JSON mode", async () => {
  const f = fixture();
  try {
    registerLocalApproval(async () => {
      throw new Error("Discovery must not prompt");
    });
    await runOutput(true, () => runCommand(f.command, { rawArgs: ["check"] }));
    expect(process.exitCode ?? 0).toBe(0);
    expect(f.calls.map((call) => [call.method, call.path])).toEqual([
      ["GET", "/api/version"],
      ["GET", "/api/upgrade/check"],
    ]);
  } finally {
    f.close();
  }
});

test("trusted exact-body CLI apply uses native input unchanged and makes no automatic retry", async () => {
  const f = fixture();
  const body = { inspectionToken: "token", confirm: "digest", idempotencyKey: "same-key" };
  try {
    registerLocalApproval(async (approval) => {
      expect(approval.operation).toBe("upgrade_apply");
      expect(approval.target).toEqual(body);
      expect(f.calls).toHaveLength(0);
      return true;
    }, "http://127.0.0.1:7777");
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
