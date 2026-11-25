import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "bun:test";
import {
  daemonRestartArgv,
  extractAssets,
  registerEmbeddedAssets,
  resolveAssetRoots,
  runtimeKind,
  sourceRoot,
  sourceRoots,
} from "./assets.js";

test("detects a compiled binary by its virtual main path", () => {
  expect(runtimeKind("/$bunfs/root/arise")).toBe("compiled");
  expect(runtimeKind("/home/u/arise/packages/server/src/boot/main.ts")).toBe("source");
});

test("the current test process runs from source", () => {
  expect(runtimeKind()).toBe("source");
});

test("compiled restart spawns the daemon subcommand", () => {
  expect(daemonRestartArgv("compiled", "/usr/local/bin/arise", ["/usr/local/bin/arise", "/$bunfs/root/arise", "daemon"])).toEqual([
    "/usr/local/bin/arise",
    "daemon",
  ]);
});

test("source restart keeps the original script arguments", () => {
  expect(daemonRestartArgv("source", "/usr/bin/bun", ["/usr/bin/bun", "/repo/main.ts", "--flag"])).toEqual([
    "/usr/bin/bun",
    "/repo/main.ts",
    "--flag",
  ]);
});

function fixture(): { dir: string; files: Record<string, string> } {
  const dir = mkdtempSync(join(tmpdir(), "arise-assets-"));
  mkdirSync(join(dir, "src"), { recursive: true });
  const files: Record<string, string> = {};
  for (const [name, text] of Object.entries({
    "defaults/config.yaml": "configVersion: 1\n",
    "builtins/code/arise-pack.yaml": "id: code\n",
    "dashboard/assets/app.js": "console.log(1)\n",
  })) {
    const source = join(dir, "src", name.replaceAll("/", "_"));
    writeFileSync(source, text);
    files[name] = source;
  }
  return { dir, files };
}

test("source roots point into the repository", () => {
  const roots = sourceRoots();
  expect(existsSync(join(roots.defaults, "config.yaml"))).toBe(true);
  expect(existsSync(join(roots.builtins, "code", "arise-pack.yaml"))).toBe(true);
  expect(roots.dashboard.endsWith(join("dashboard", "dist"))).toBe(true);
  expect(resolveAssetRoots("/unused", "source")).resolves.toEqual(roots);
});

test("the source tree root exists only in source mode", () => {
  expect(existsSync(join(sourceRoot("source") ?? "", "AGENTS.md"))).toBe(true);
  expect(sourceRoot("compiled")).toBeNull();
});

test("extracts embedded files once into a content-addressed directory", async () => {
  const { dir, files } = fixture();
  const parent = join(dir, "runtime");
  const roots = await extractAssets({ hash: "abc123", files }, parent);
  expect(readFileSync(join(roots.defaults, "config.yaml"), "utf8")).toBe("configVersion: 1\n");
  expect(readFileSync(join(roots.builtins, "code", "arise-pack.yaml"), "utf8")).toBe("id: code\n");
  expect(readFileSync(join(roots.dashboard, "assets", "app.js"), "utf8")).toBe("console.log(1)\n");
  writeFileSync(join(roots.defaults, "marker"), "kept");
  const again = await extractAssets({ hash: "abc123", files }, parent);
  expect(again).toEqual(roots);
  expect(existsSync(join(again.defaults, "marker"))).toBe(true);
});

test("a new hash replaces older extractions and leaves staging directories alone", async () => {
  const { dir, files } = fixture();
  const parent = join(dir, "runtime");
  await extractAssets({ hash: "old", files }, parent);
  mkdirSync(join(parent, ".staging-other"));
  const roots = await extractAssets({ hash: "new", files }, parent);
  expect(readdirSync(parent).sort()).toEqual([".staging-other", "new"]);
  expect(existsSync(join(roots.defaults, "config.yaml"))).toBe(true);
});

test("an empty asset kind still gets a directory", async () => {
  const { dir, files } = fixture();
  const roots = await extractAssets(
    { hash: "partial", files: { "defaults/config.yaml": files["defaults/config.yaml"] ?? "" } },
    join(dir, "runtime"),
  );
  expect(existsSync(roots.dashboard)).toBe(true);
  expect(existsSync(roots.builtins)).toBe(true);
});

test("a failed extraction leaves no staging directory behind", async () => {
  const { dir } = fixture();
  const parent = join(dir, "runtime");
  await expect(extractAssets({ hash: "broken", files: { "defaults/x.yaml": join(dir, "missing") } }, parent)).rejects.toThrow();
  expect(readdirSync(parent)).toEqual([]);
});

test("a compiled run without embedded assets fails clearly, then extracts under the home", async () => {
  await expect(resolveAssetRoots("/unused", "compiled")).rejects.toThrow("without embedded assets");
  const { dir, files } = fixture();
  registerEmbeddedAssets({ hash: "reg1", files });
  const roots = await resolveAssetRoots(dir, "compiled");
  expect(roots.defaults).toBe(join(dir, "runtime", "assets", "reg1", "defaults"));
  expect(existsSync(join(roots.defaults, "config.yaml"))).toBe(true);
});
