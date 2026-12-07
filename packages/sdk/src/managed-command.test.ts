import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ManagedCommandError, ManagedOutputLimitError, runManagedCommand, runManagedCommandBytes } from "./index.js";
import { probeProcess } from "./process-identity.js";
import { openProcessLedger } from "./process-ledger.js";

const roots: string[] = [];
const originalHome = Bun.env["ARISE_HOME"];

afterEach(() => {
  if (originalHome === undefined) delete Bun.env["ARISE_HOME"];
  else Bun.env["ARISE_HOME"] = originalHome;
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function environment() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "arise-managed-command-")));
  roots.push(root);
  return { root, env: { ...process.env, ARISE_HOME: root } };
}

test("root command export preserves cwd, environment, EOF and final-newline semantics", async () => {
  const { root, env } = environment();
  const result = await runManagedCommand(["/bin/sh", "-c", 'read ignored; printf "%s\\n\\n" "$VALUE"; pwd >&2'], {
    cwd: root,
    env: { ...env, VALUE: "managed" },
  });
  expect(result).toEqual({ exitCode: 0, stdout: "managed\n", stderr: root });
  expect(openProcessLedger(join(root, "state", "ownership")).read()).toEqual([]);
});

test("command failures are structured and optional rejection retains their output", async () => {
  const { root, env } = environment();
  const command = ["/bin/sh", "-c", "printf output; printf problem >&2; exit 7"];
  const result = await runManagedCommand(command, { env, reject: false });
  expect(result).toEqual({ exitCode: 7, stdout: "output", stderr: "problem" });
  try {
    await runManagedCommand(command, { env });
    throw new Error("failure was accepted");
  } catch (error) {
    expect(error).toBeInstanceOf(ManagedCommandError);
    expect(error).toMatchObject({ name: "ManagedCommandError", exitCode: 7, stdout: "output", stderr: "problem" });
  }
  expect(openProcessLedger(join(root, "state", "ownership")).read()).toEqual([]);
});

test("output limits reap the process group instead of leaving blocked producers", async () => {
  const { root, env } = environment();
  for (const stream of ["", ">&2"]) {
    const marker = join(root, `producer-${stream.length}`);
    await expect(
      runManagedCommand(["/bin/sh", "-c", `echo $$ > "$MARKER"; trap '' TERM; while :; do printf 'overflow-data' ${stream}; done`], {
        env: { ...env, MARKER: marker },
        maxOutputBytes: 3,
      }),
    ).rejects.toThrow("output exceeds limit");
    const pid = Number(await Bun.file(marker).text());
    expect(Number.isSafeInteger(pid) && pid > 1).toBe(true);
    const deadline = Date.now() + 1500;
    while (probeProcess(pid).status !== "dead" && Date.now() < deadline) await Bun.sleep(10);
    expect(probeProcess(pid).status).toBe("dead");
  }
}, 10000);

test("invalid output limits never execute or create ownership state", async () => {
  const { root, env } = environment();
  for (const maxOutputBytes of [0, -1, 0.1, Number.NaN, Number.POSITIVE_INFINITY]) {
    await expect(runManagedCommand(["/bin/sh", "-c", "exit 0"], { env, maxOutputBytes })).rejects.toThrow("invalid");
  }
  expect(readdirSync(root)).toEqual([]);
});

test("invalid deadlines never execute or create ownership state", async () => {
  const { root, env } = environment();
  for (const timeoutMs of [0, -1, 0.1, Number.NaN, Number.POSITIVE_INFINITY, 2_147_483_648]) {
    await expect(runManagedCommand(["/bin/sh", "-c", "exit 0"], { env, timeoutMs })).rejects.toThrow("invalid managed command timeout");
  }
  expect(readdirSync(root)).toEqual([]);
});

test("command deadlines escalate across the group before returning a nonzero result", async () => {
  const { root, env } = environment();
  const marker = join(root, "deadline-descendant");
  const result = await runManagedCommand(
    ["/bin/sh", "-c", `trap '' TERM; sh -c 'trap "" TERM; echo $$ > "$MARKER"; exec sleep 60' & wait`],
    { env: { ...env, MARKER: marker }, timeoutMs: 500, reject: false },
  );
  expect(result.exitCode).not.toBe(0);
  const pid = Number(await Bun.file(marker).text());
  expect(Number.isSafeInteger(pid) && pid > 1).toBe(true);
  const deadline = Date.now() + 1500;
  while (probeProcess(pid).status !== "dead" && Date.now() < deadline) await Bun.sleep(10);
  expect(probeProcess(pid).status).toBe("dead");
}, 30000);

test("omitted subprocess environment still uses the owner's configured home", async () => {
  const { root } = environment();
  Bun.env["ARISE_HOME"] = root;
  expect(await runManagedCommand(["/bin/sh", "-c", 'printf "%s" "$ARISE_HOME"'])).toEqual({ exitCode: 0, stdout: root, stderr: "" });
  expect(openProcessLedger(join(root, "state", "ownership")).read()).toEqual([]);
});

test("an explicitly isolated command environment cannot lose the owner's ledger home", async () => {
  const { root } = environment();
  Bun.env["ARISE_HOME"] = root;
  expect(await runManagedCommand(["/bin/sh", "-c", "printf isolated"], { env: { PATH: "/usr/bin:/bin" } })).toEqual({
    exitCode: 0,
    stdout: "isolated",
    stderr: "",
  });
  expect(openProcessLedger(join(root, "state", "ownership")).read()).toEqual([]);
});

test("execution failures remain errors even when nonzero exits are accepted", async () => {
  const { root, env } = environment();
  await expect(runManagedCommand([join(root, "missing")], { env, reject: false })).rejects.toThrow();
  expect(openProcessLedger(join(root, "state", "ownership")).read()).toEqual([]);
});

test("input reaches stdin while output drains, and final newlines can be preserved", async () => {
  const { root, env } = environment();
  const input = "x".repeat(300_000);
  const result = await runManagedCommand(["/bin/sh", "-c", "cat; printf '\\n'"], { env, input, stripFinalNewline: false });
  expect(result.stdout.length).toBe(input.length + 1);
  expect(result.stdout.endsWith("x\n")).toBe(true);
  expect(openProcessLedger(join(root, "state", "ownership")).read()).toEqual([]);
});

test("extended environments add variables to the inherited environment", async () => {
  const { root, env } = environment();
  Bun.env["ARISE_HOME"] = root;
  Bun.env["ARISE_MANAGED_INHERITED"] = "inherited";
  try {
    const result = await runManagedCommand(["/bin/sh", "-c", 'printf "%s|%s" "$ARISE_MANAGED_INHERITED" "$EXTRA"'], {
      env: { EXTRA: env.ARISE_HOME },
      extendEnv: true,
    });
    expect(result.stdout).toBe(`inherited|${root}`);
  } finally {
    delete Bun.env["ARISE_MANAGED_INHERITED"];
  }
});

test("byte output is returned unmodified and limit errors are typed", async () => {
  const { env } = environment();
  const bytes = await runManagedCommandBytes(["/bin/sh", "-c", "printf 'a\\000b\\n'"], { env });
  expect([...bytes.stdout]).toEqual([97, 0, 98, 10]);
  await expect(runManagedCommandBytes(["/bin/sh", "-c", "printf data; exit 3"], { env })).rejects.toMatchObject({
    exitCode: 3,
    stdout: "data",
  });
  await expect(runManagedCommand(["/bin/sh", "-c", "printf overflow"], { env, maxOutputBytes: 2 })).rejects.toBeInstanceOf(
    ManagedOutputLimitError,
  );
});
