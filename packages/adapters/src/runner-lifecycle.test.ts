import { expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { probeProcess } from "@arise/sdk/process";
import { openProcessLedger } from "@arise/sdk/process-ledger";

async function until(check: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 400; attempt++) {
    if (check()) return;
    await Bun.sleep(25);
  }
  throw new Error("runner lifecycle condition was not reached");
}

function alive(pid: number): boolean {
  return pid > 1 && probeProcess(pid).status !== "dead";
}

const hang = `trap "" TERM; sh -c 'trap "" TERM; echo $$ > "$MARKER"; exec sleep 60' & wait`;

const owners = [
  {
    name: "script step",
    source: (root: string, marker: string) => {
      const path = join(root, "step.sh");
      writeFileSync(path, `#!/bin/sh\n${hang}\n`);
      chmodSync(path, 0o700);
      return `
import { createScriptRunner } from ${JSON.stringify(join(import.meta.dir, "script-runner.ts"))};
const runner = createScriptRunner(() => ({ ...Bun.env, ARISE_HOME: ${JSON.stringify(root)} }));
await runner.run({ path: ${JSON.stringify(path)}, args: [], cwd: ${JSON.stringify(root)}, env: { MARKER: ${JSON.stringify(marker)} }, input: "", timeoutSec: 120 });
`;
    },
  },
  {
    name: "shell command",
    source: (root: string, marker: string) => `
import { createShellRunner } from ${JSON.stringify(join(import.meta.dir, "shell-runner.ts"))};
const shell = createShellRunner({ env: { ...Bun.env, ARISE_HOME: ${JSON.stringify(root)}, MARKER: ${JSON.stringify(marker)} } });
await shell.run(${JSON.stringify(root)}, [{ name: "hang", run: ${JSON.stringify(hang)} }]);
`,
  },
];

for (const owner of owners) {
  test(`owner SIGKILL during a ${owner.name} reaps the supervised group`, async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "arise-runner-owner-")));
    const marker = join(root, "descendant");
    const child = Bun.spawn([process.execPath, "-e", owner.source(root, marker)], { stdout: "ignore", stderr: "ignore" });
    let descendant = 0;
    let guardian = 0;
    try {
      await until(() => existsSync(marker) && readFileSync(marker, "utf8").trim() !== "");
      descendant = Number(readFileSync(marker, "utf8"));
      const entry = openProcessLedger(join(root, "state", "ownership")).read()[0];
      guardian = entry?.process.pid ?? 0;
      expect(entry?.owner.pid).toBe(child.pid);
      expect(alive(descendant)).toBe(true);
      child.kill("SIGKILL");
      await child.exited;
      await until(() => !alive(descendant) && !alive(guardian));
      expect(alive(descendant)).toBe(false);
      expect(alive(guardian)).toBe(false);
    } finally {
      for (const pid of [child.pid, guardian, descendant]) {
        if (alive(pid)) process.kill(pid, "SIGKILL");
      }
      await child.exited;
      rmSync(root, { recursive: true, force: true });
    }
  }, 30000);
}
