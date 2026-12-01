import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

async function createFixture(root: string): Promise<void> {
  await writeFile(join(root, "bunfig.toml"), "[test]\n");
  await writeFile(
    join(root, "shared.ts"),
    "export function choose(value: boolean) {\n  if (value) return 'left';\n  return 'right';\n}\nexport function common() {\n  return 42;\n}\n",
  );
  await writeFile(join(root, "mock-target.ts"), "export const value = 'original';\n");
  for (const [name, value] of [
    ["alpha", true],
    ["beta", false],
  ] as const) {
    await writeFile(
      join(root, `${name}.test.ts`),
      `import { beforeAll, afterAll, expect, mock, test } from "bun:test";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { choose, common } from "./shared.ts";
beforeAll(() => {
  expect(Reflect.get(globalThis, "fixtureOwner")).toBeUndefined();
  Reflect.set(globalThis, "fixtureOwner", ${JSON.stringify(name)});
  appendFileSync(${JSON.stringify(join(root, "workers"))}, process.pid + "\\n");
});
afterAll(() => { expect(Reflect.get(globalThis, "fixtureOwner")).toBe(${JSON.stringify(name)}); });
test("isolated hooks, mocks and snapshot", async () => {
  ${value ? 'mock.module("./mock-target.ts", () => ({ value: "mocked" }));' : ""}
  const target = await import("./mock-target.ts");
  expect(target.value).toBe(${JSON.stringify(value ? "mocked" : "original")});
  expect(choose(${value})).toMatchInlineSnapshot(${JSON.stringify(JSON.stringify(value ? "left" : "right"))});
  expect(common()).toBe(42);
  if (readFileSync(${JSON.stringify(join(root, "mode"))}, "utf8") === "parallel") {
    writeFileSync(${JSON.stringify(join(root, `${name}.ready`))}, "");
    const peer = ${JSON.stringify(join(root, `${name === "alpha" ? "beta" : "alpha"}.ready`))};
    const deadline = Date.now() + 3000;
    while (!existsSync(peer) && Date.now() < deadline) await Bun.sleep(10);
    expect(existsSync(peer)).toBe(true);
  }
});
`,
    );
  }
}

async function runFixture(root: string, workers: number) {
  const output = `coverage-${workers}`;
  await writeFile(join(root, "mode"), workers === 1 ? "serial" : "parallel");
  const child = Bun.spawn(
    [
      process.execPath,
      "test",
      "--ci",
      `--parallel=${workers}`,
      "--parallel-delay=0",
      "--coverage-reporter=lcov",
      `--coverage-dir=${output}`,
    ],
    { cwd: root, stdout: "pipe", stderr: "pipe", timeout: 10_000 },
  );
  const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
  expect({ code, stdout, stderr }).toEqual({ code: 0, stdout: expect.any(String), stderr: expect.any(String) });
  return { lcov: await readFile(join(root, output, "lcov.info"), "utf8"), stdout, stderr };
}

function sharedRecord(lcov: string): string {
  const record = lcov.split("end_of_record").find((entry) => entry.includes("SF:shared.ts\n"));
  if (record === undefined) throw new Error("native workers did not report shared source coverage");
  return record.trim();
}

test("native file workers preserve shared-source coverage, snapshots, hooks and mock isolation", async () => {
  const root = await mkdtemp(join(tmpdir(), "arise-native-parallel-"));
  try {
    await createFixture(root);
    const serial = await runFixture(root, 1);
    const parallel = await runFixture(root, 2);
    expect(parallel.stderr).toContain("Ran 2 tests across 2 files");
    expect(serial.stderr).toContain("Ran 2 tests across 2 files");
    expect(
      parallel.lcov
        .split("end_of_record")
        .map((entry) => entry.trim())
        .sort(),
    ).toEqual(
      serial.lcov
        .split("end_of_record")
        .map((entry) => entry.trim())
        .sort(),
    );
    expect(sharedRecord(parallel.lcov)).toBe(sharedRecord(serial.lcov));
    expect(sharedRecord(parallel.lcov)).toContain("DA:6,2");
    expect(sharedRecord(parallel.lcov)).toContain("FNF:2\nFNH:2");
    const workers = (await readFile(join(root, "workers"), "utf8")).trim().split("\n");
    expect(workers).toHaveLength(4);
    expect(new Set(workers.slice(2)).size).toBe(2);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 30_000);
