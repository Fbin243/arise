import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnManaged } from "./managed-process.js";
import { probeProcess, probeProcessGroup } from "./process-identity.js";
import { openProcessLedger } from "./process-ledger.js";
import { reconcileProcesses } from "./process-reconcile.js";

test("managed execution preserves input, environment, output and exit codes, then releases its record", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "arise-managed-")));
  try {
    const child = await spawnManaged(["sh", "-c", 'cat; printf "$VALUE" >&2; exit 7'], {
      root,
      env: { PATH: "/usr/bin:/bin", VALUE: "secret" },
    });
    const ledger = openProcessLedger(root);
    const records = ledger.read();
    expect(child.exitCode).toBeNull();
    expect(records).toHaveLength(1);
    expect(records[0]?.process.pid).toBe(child.pid);
    expect(child.commandIdentity?.groupId).toBe(child.pid);
    const command = child.commandIdentity;
    if (command === undefined) throw new Error("managed command identity missing");
    expect(probeProcess(command.pid)).toEqual({ status: "alive", identity: command });
    expect(JSON.stringify(records)).not.toContain("secret");
    child.stdin.write("input");
    await child.stdin.end();
    const [code, out, err] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
    expect({ code, out, err }).toEqual({ code: 7, out: "input", err: "secret" });
    expect(child.exitCode).toBe(7);
    expect(ledger.read()).toEqual([]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("normal completion confirms that TERM-resistant descendants have left the process group", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "arise-managed-")));
  const marker = join(root, "descendant");
  const ledger = join(root, "ledger");
  const child = await spawnManaged(["sh", "-c", 'sh -c \'trap "" TERM; echo $$ > "$MARKER"; exec sleep 60\' & cat >/dev/null'], {
    root: ledger,
    env: { PATH: "/usr/bin:/bin", MARKER: marker },
  });
  try {
    await until(() => existsSync(marker));
    const descendant = Number(readFileSync(marker, "utf8").trim());
    expect(Number.isSafeInteger(descendant) && descendant > 1).toBe(true);
    await child.stdin.end();
    const [code] = await Promise.all([child.exited, child.stdout.pipeTo(new WritableStream()), child.stderr.pipeTo(new WritableStream())]);
    expect(code).toBe(0);
    expect(exited(descendant)).toBe(true);
    expect(probeProcessGroup(child.pid)).toBe("empty");
    expect(openProcessLedger(ledger).read()).toEqual([]);
  } finally {
    if (child.exitCode === null) child.kill();
    await child.exited;
    rmSync(root, { recursive: true, force: true });
  }
}, 15000);

test("commands receive the actual supervisor identity instead of inherited parent bindings", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "arise-managed-")));
  try {
    const child = await spawnManaged(["sh", "-c", 'printf "%s\\n%s\\n%s\\n" "$PPID" "$ARISE_PARENT_PID" "$ARISE_PARENT_START_ID"; cat'], {
      root,
      env: { PATH: "/usr/bin:/bin", ARISE_PARENT_PID: "2", ARISE_PARENT_START_ID: "stale" },
    });
    const entry = openProcessLedger(root).read()[0];
    if (entry === undefined) throw new Error("managed command registration missing");
    await child.stdin.end();
    const [code, output] = await Promise.all([child.exited, new Response(child.stdout).text()]);
    expect(code).toBe(0);
    expect(output.trim().split("\n")).toEqual([String(child.pid), String(child.pid), entry.process.startId]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("ignored output cannot block a managed command on unread pipes", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "arise-managed-")));
  try {
    const child = await spawnManaged(["sh", "-c", "dd if=/dev/zero bs=65536 count=32; dd if=/dev/zero bs=65536 count=32 >&2"], {
      root,
      env: { PATH: "/usr/bin:/bin" },
      output: "ignore",
    });
    await child.stdin.end();
    expect(await child.exited).toBe(0);
    expect(await new Response(child.stdout).text()).toBe("");
    expect(await new Response(child.stderr).text()).toBe("");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("handoffs persist the target identity before detaching and retain supervisor-owned logs", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "arise-handoff-")));
  const logFile = join(root, "output");
  const child = await spawnManaged(["sh", "-c", "printf handed-off; printf error >&2; cat"], {
    root: join(root, "ledger"),
    handoff: true,
    output: "ignore",
    logFile,
    env: { PATH: "/usr/bin:/bin" },
  });
  try {
    const entry = openProcessLedger(join(root, "ledger")).read()[0];
    expect(entry?.owner).toEqual(child.commandIdentity);
    expect(child.commandIdentity?.pid).not.toBe(process.pid);
    expect(child.commandIdentity?.groupId).toBe(child.pid);
    child.detach();
    await child.stdin.end();
    expect(await child.exited).toBeGreaterThanOrEqual(0);
    expect(readFileSync(logFile, "utf8")).toBe("handed-offerror");
    expect(openProcessLedger(join(root, "ledger")).read()).toHaveLength(1);
    expect(() => child.detach()).not.toThrow();
  } finally {
    if (child.exitCode === null) child.kill();
    await child.exited;
    rmSync(root, { recursive: true, force: true });
  }
});

test("unreadable or unknown ledger content prevents command execution", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "arise-managed-")));
  const marker = join(root, "executed");
  try {
    await Bun.write(join(root, "unknown"), "corrupt");
    await expect(spawnManaged(["sh", "-c", 'touch "$1"', "sh", marker], { root, env: { PATH: "/usr/bin:/bin" } })).rejects.toThrow();
    expect(existsSync(marker)).toBe(false);
    expect(readFileSync(join(root, "unknown"), "utf8")).toBe("corrupt");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 10000);

test("missing commands reject and remove their ownership records", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "arise-managed-")));
  try {
    await expect(spawnManaged(["arise-command-that-does-not-exist"], { root, env: { PATH: "/usr/bin:/bin" } })).rejects.toThrow();
    expect(openProcessLedger(root).read()).toEqual([]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

interface WaitClock {
  now(): number;
  sleep(ms: number): Promise<unknown>;
}

async function until(check: () => boolean, clock: WaitClock = { now: () => performance.now(), sleep: Bun.sleep }): Promise<void> {
  const deadline = clock.now() + 5000;
  while (clock.now() < deadline) {
    const ready = check();
    if (clock.now() >= deadline) break;
    if (ready) return;
    await clock.sleep(25);
  }
  throw new Error("managed cleanup did not finish within 5000ms");
}

function exited(pid: number, signal: (pid: number) => void = (value) => process.kill(value, 0)): boolean {
  try {
    signal(pid);
    return false;
  } catch (error) {
    if (error instanceof Error && Reflect.get(error, "code") === "ESRCH") return true;
    throw error;
  }
}

test("lifecycle waits account for time spent in slow checks rather than multiplying probe timeouts", async () => {
  let elapsed = 0;
  let calls = 0;
  const clock = {
    now: () => elapsed,
    sleep: async (ms: number) => {
      elapsed += ms;
    },
  };
  await expect(
    until(() => {
      elapsed += 3000;
      calls++;
      return false;
    }, clock),
  ).rejects.toThrow("within 5000ms");
  expect(calls).toBe(2);
  expect(elapsed).toBe(6025);
});

test("lifecycle exit checks use only signal zero and never interpret uncertain errors as death", () => {
  expect(exited(101, (pid) => expect(pid).toBe(101))).toBe(false);
  expect(
    exited(101, () => {
      throw Object.assign(new Error("gone"), { code: "ESRCH" });
    }),
  ).toBe(true);
  for (const code of ["EPERM", "EIO"]) {
    expect(() =>
      exited(101, () => {
        throw Object.assign(new Error(code), { code });
      }),
    ).toThrow(code);
  }
});

test("guardian survives owner SIGKILL and kills TERM-resistant descendants", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "arise-managed-")));
  const ledgerRoot = join(root, "ledger");
  const marker = join(root, "descendant");
  const source = `
    import { spawnManaged } from ${JSON.stringify(join(import.meta.dir, "managed-process.ts"))};
    const child = await spawnManaged(["sh", "-c", 'trap "" TERM; sh -c \\'trap "" TERM; echo $$ > "$1"; exec sleep 60\\' sh "$1" & wait', "sh", ${JSON.stringify(marker)}], { root: ${JSON.stringify(ledgerRoot)}, env: { PATH: "/usr/bin:/bin" } });
    await child.exited;
  `;
  const owner = Bun.spawn([process.execPath, "-e", source], { stdout: "ignore", stderr: "pipe" });
  let descendant = 0;
  let guardian = 0;
  try {
    await until(() => existsSync(marker));
    descendant = Number(readFileSync(marker, "utf8").trim());
    guardian = openProcessLedger(ledgerRoot).read()[0]?.process.pid ?? 0;
    expect(descendant).toBeGreaterThan(1);
    expect(guardian).toBeGreaterThan(1);
    owner.kill("SIGKILL");
    await owner.exited;
    await until(() => exited(guardian) && exited(descendant));
    expect(exited(descendant)).toBe(true);
  } finally {
    owner.kill("SIGKILL");
    await owner.exited;
    for (const pid of [guardian, descendant]) {
      if (pid > 1 && probeProcess(pid).status === "alive") process.kill(pid, "SIGKILL");
    }
    rmSync(root, { recursive: true, force: true });
  }
}, 15000);

test("owner and supervisor SIGKILL preserve evidence until the surviving group is confirmed empty", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "arise-managed-crash-")));
  const ledgerRoot = join(root, "ledger");
  const marker = join(root, "descendant");
  const source = `
    import { spawnManaged } from ${JSON.stringify(join(import.meta.dir, "managed-process.ts"))};
    const child = await spawnManaged(["sh", "-c", 'trap "" TERM; echo $$ > "$1"; exec sleep 60', "sh", ${JSON.stringify(marker)}], { root: ${JSON.stringify(ledgerRoot)}, env: { PATH: "/usr/bin:/bin" } });
    await child.exited;
    setInterval(() => undefined, 1000);
  `;
  const owner = Bun.spawn([process.execPath, "-e", source], { stdout: "ignore", stderr: "pipe" });
  let guardian = 0;
  let descendant = 0;
  try {
    await until(() => existsSync(marker));
    descendant = Number(readFileSync(marker, "utf8").trim());
    const ledger = openProcessLedger(ledgerRoot);
    const entry = ledger.read()[0];
    if (entry === undefined) throw new Error("missing ownership record");
    guardian = entry.process.pid;
    process.kill(guardian, "SIGKILL");
    await until(() => exited(guardian));
    await Bun.sleep(100);
    expect(ledger.read()).toEqual([entry]);
    owner.kill("SIGKILL");
    await owner.exited;
    expect(probeProcess(descendant).status).toBe("alive");
    expect(probeProcessGroup(guardian)).toBe("present");
    const options = { now: entry.createdAt + 60_000 };
    expect((await reconcileProcesses(ledgerRoot, { ...options, dryRun: true })).actions[0]?.result).toBe("unknown");
    expect((await reconcileProcesses(ledgerRoot, options)).actions[0]?.result).toBe("unknown");
    expect(ledger.read()).toEqual([entry]);
    process.kill(descendant, "SIGKILL");
    await until(() => probeProcessGroup(guardian) === "empty");
    expect((await reconcileProcesses(ledgerRoot, options)).actions[0]?.result).toBe("removed");
    expect(ledger.read()).toEqual([]);
  } finally {
    owner.kill("SIGKILL");
    await owner.exited;
    for (const pid of [guardian, descendant]) {
      if (pid > 1 && probeProcess(pid).status === "alive") process.kill(pid, "SIGKILL");
    }
    rmSync(root, { recursive: true, force: true });
  }
}, 15000);

test("compiled execution uses the embedded supervisor without a Bun executable on PATH", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "arise-managed-native-")));
  try {
    const source = join(root, "entry.ts");
    const binary = join(root, "native");
    await Bun.write(
      source,
      `
      import { processSupervisorMain } from ${JSON.stringify(join(import.meta.dir, "process-supervisor.ts"))};
      import { spawnManaged } from ${JSON.stringify(join(import.meta.dir, "managed-process.ts"))};
      import { runManagedCommand } from ${JSON.stringify(join(import.meta.dir, "index.ts"))};
      if (process.argv[2] === "__arise-process-supervisor") process.exit(await processSupervisorMain());
      const child = await spawnManaged(["/bin/sh", "-c", "printf native; exit 9"], { root: ${JSON.stringify(join(root, "ledger"))}, env: { PATH: "/usr/bin:/bin" } });
      const [code, output] = await Promise.all([child.exited, new Response(child.stdout).text()]);
      const result = await runManagedCommand(["/bin/sh", "-c", "printf root-export"], { env: { PATH: "/usr/bin:/bin", ARISE_HOME: ${JSON.stringify(join(root, "home"))} } });
      process.stdout.write(JSON.stringify({ code, output, result }));
    `,
    );
    const build = Bun.spawn([process.execPath, "build", "--compile", source, "--outfile", binary], { stdout: "ignore", stderr: "pipe" });
    const [buildCode, buildError] = await Promise.all([build.exited, new Response(build.stderr).text()]);
    expect({ code: buildCode, error: buildError.includes("error:") }).toEqual({ code: 0, error: false });
    const child = Bun.spawn([binary], { stdout: "pipe", stderr: "pipe", env: { PATH: "/usr/bin:/bin" } });
    const [code, output, error] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
    expect({ code, output, error }).toEqual({
      code: 0,
      output: '{"code":9,"output":"native","result":{"stdout":"root-export","stderr":"","exitCode":0}}',
      error: "",
    });
    expect(openProcessLedger(join(root, "ledger")).read()).toEqual([]);
    expect(openProcessLedger(join(root, "home", "state", "ownership")).read()).toEqual([]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 30000);
