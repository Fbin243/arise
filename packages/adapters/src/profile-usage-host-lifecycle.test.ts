import { expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { probeProcess, type ProcessIdentity } from "@arise/sdk/process";
import { openProcessLedger } from "@arise/sdk/process-ledger";
import { claudeKeychainService } from "./profile-usage-host.js";

async function until(check: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 350; attempt++) {
    if (check()) return;
    await Bun.sleep(25);
  }
  throw new Error("keychain lifecycle condition was not reached");
}

function cleanup(identities: ProcessIdentity[]): void {
  for (const recorded of identities) {
    const current = probeProcess(recorded.pid);
    if (current.status === "alive" && current.identity.startId === recorded.startId) process.kill(recorded.pid, "SIGKILL");
  }
}

function owner(root: string, body: string) {
  const binary = join(root, "security");
  writeFileSync(binary, `#!/bin/sh\n${body}\n`);
  chmodSync(binary, 0o700);
  const source = `
import { defaultClaudeHostSources } from ${JSON.stringify(join(import.meta.dir, "profile-usage-host.ts"))};
const result = await defaultClaudeHostSources(${JSON.stringify(join(root, "account"))}).keychain();
process.stdout.write(JSON.stringify(result ?? null));
`;
  return Bun.spawn([process.execPath, "-e", source], {
    env: { ...process.env, PATH: `${root}:/usr/bin:/bin`, ARISE_HOME: root, MARKER: join(root, "descendant") },
    stdout: "pipe",
    stderr: "pipe",
  });
}

test("managed keychain lookup preserves the isolated service, drains stderr and handles missing credentials", async () => {
  const root = mkdtempSync(join(tmpdir(), "arise-keychain-result-"));
  try {
    const child = owner(root, `printf '%s\\n' "$@" > "$ARISE_HOME/arguments"; head -c 200000 /dev/zero >&2; printf private-fixture-token`);
    const [output, errors, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    expect(code).toBe(0);
    expect(errors).toBe("");
    expect(JSON.parse(output)).toBe("private-fixture-token");
    expect(readFileSync(join(root, "arguments"), "utf8").split("\n")).toEqual([
      "find-generic-password",
      "-s",
      claudeKeychainService(join(root, "account")),
      "-w",
      "",
    ]);
    expect(JSON.stringify(openProcessLedger(join(root, "state", "ownership")).read())).not.toContain("private-fixture-token");
    const missing = owner(root, "printf ignored; exit 1");
    const [missingOutput, missingCode] = await Promise.all([new Response(missing.stdout).text(), missing.exited]);
    expect(missingCode).toBe(0);
    expect(JSON.parse(missingOutput)).toBeNull();
    expect(await new Response(missing.stderr).text()).toBe("");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

for (const ending of ["SIGKILL", "deadline"]) {
  test(`keychain ${ending} terminates TERM-resistant descendants without exposing credential output`, async () => {
    const root = mkdtempSync(join(tmpdir(), "arise-keychain-owned-"));
    const marker = join(root, "descendant");
    const child = owner(root, `trap '' TERM\nsh -c 'trap "" TERM; echo $$ > "$MARKER"; exec sleep 60' &\nwait`);
    const identities: ProcessIdentity[] = [];
    const current = probeProcess(child.pid);
    if (current.status === "alive") identities.push(current.identity);
    const output = new Response(child.stdout).text();
    const errors = new Response(child.stderr).text();
    try {
      await until(() => existsSync(marker));
      const descendant = Number(readFileSync(marker, "utf8"));
      const observed = probeProcess(descendant);
      if (observed.status !== "alive") throw new Error("keychain descendant identity unavailable");
      identities.push(observed.identity);
      const entry = openProcessLedger(join(root, "state", "ownership"))
        .read()
        .find((item) => item.process.groupId === observed.identity.groupId);
      if (entry === undefined) throw new Error("keychain ownership record missing");
      identities.push(entry.process);
      expect(entry.owner.pid).toBe(child.pid);
      if (ending === "SIGKILL") child.kill("SIGKILL");
      await child.exited;
      await until(() => probeProcess(descendant).status === "dead" && probeProcess(entry.process.pid).status === "dead");
      expect(probeProcess(descendant).status).toBe("dead");
      expect(await output).toBe(ending === "deadline" ? "null" : "");
      expect(await errors).toBe("");
    } finally {
      cleanup(identities);
      await child.exited;
      await output;
      await errors;
      rmSync(root, { recursive: true, force: true });
    }
  }, 15000);
}
