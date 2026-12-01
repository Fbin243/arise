import { afterEach, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCommand } from "citty";
import { permissionsCommand } from "./permissions-command.js";
import { OwnerPolicy } from "./owner-policy.js";
import { registerLocalApproval, runOutput } from "./output.js";

afterEach(() => {
  registerLocalApproval();
  process.exitCode = 0;
});

test("policy mutation requires exact interactive approval, rejects sensitive grants and supports unattended revocation", async () => {
  const home = mkdtempSync(join(tmpdir(), "opencode", "cli-permissions-"));
  const policy = new OwnerPolicy(home);
  const daemon = "http://127.0.0.1:7777";
  const command = permissionsCommand(daemon, policy);
  const log = spyOn(console, "log").mockImplementation(() => undefined);
  try {
    await expect(runCommand(command, { rawArgs: ["grant", "start"] })).rejects.toMatchObject({ code: "CONFIRMATION_REQUIRED" });
    await expect(runCommand(command, { rawArgs: ["grant", "connectKey"] })).rejects.toMatchObject({ code: "INVALID_GRANT" });
    registerLocalApproval(async (request) => {
      expect(request.operation).toBe("owner_policy_grant");
      expect(request.target).toEqual({ daemon, operation: "start" });
      return true;
    }, daemon);
    await runOutput(true, () => runCommand(command, { rawArgs: ["grant", "start"] }));
    expect(policy.allows(daemon, "start")).toBe(false);
    expect(process.exitCode).toBe(1);
    process.exitCode = 0;
    await runCommand(command, { rawArgs: ["grant", "start"] });
    expect(policy.allows(daemon, "start")).toBe(true);
    await runCommand(command, { rawArgs: ["list"] });
    expect(String(log.mock.calls.at(-1)?.[0])).toContain('"operations":["start"]');
    registerLocalApproval();
    await runOutput(true, () => runCommand(command, { rawArgs: ["revoke", "start"] }));
    expect(policy.allows(daemon, "start")).toBe(false);
    expect(process.exitCode).not.toBe(1);
    policy.change(daemon, "retry", true);
    writeFileSync(join(home, ".arise", "cli-policy", "write.lock"), "");
    await runOutput(true, () => runCommand(command, { rawArgs: ["revoke", "retry"] }));
    expect(policy.allows(daemon, "retry")).toBe(false);
    expect(process.exitCode).not.toBe(1);
  } finally {
    log.mockRestore();
    rmSync(home, { recursive: true, force: true });
  }
});
