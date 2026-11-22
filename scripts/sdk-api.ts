import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const snapshotPath = join(root, "scripts", "sdk-api.snapshot.d.ts");

function emitDeclarations(outDir: string): void {
  const tsc = join(root, "node_modules", ".bin", "tsc");
  const res = Bun.spawnSync(
    [
      tsc,
      "-p",
      join(root, "packages", "sdk", "tsconfig.json"),
      "--declaration",
      "--emitDeclarationOnly",
      "--noEmit",
      "false",
      "--removeComments",
      "--rootDir",
      join(root, "packages", "sdk", "src"),
      "--outDir",
      outDir,
    ],
    { cwd: root, stdout: "pipe", stderr: "pipe" },
  );
  if (res.exitCode !== 0) throw new Error(`tsc failed:\n${res.stdout.toString()}${res.stderr.toString()}`);
}

function bundle(outDir: string): string {
  const files = readdirSync(outDir)
    .filter((f) => f.endsWith(".d.ts") && !f.endsWith(".test.d.ts"))
    .sort();
  return files.map((f) => `// ---- ${f} ----\n${readFileSync(join(outDir, f), "utf8")}`).join("");
}

function generate(): string {
  const outDir = mkdtempSync(join(tmpdir(), "arise-sdk-api-"));
  try {
    emitDeclarations(outDir);
    return bundle(outDir);
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
}

function showDiff(current: string): void {
  const dir = mkdtempSync(join(tmpdir(), "arise-sdk-diff-"));
  try {
    const next = join(dir, "current.d.ts");
    writeFileSync(next, current);
    const res = Bun.spawnSync(["diff", "-u", snapshotPath, next], { stdout: "pipe", stderr: "pipe" });
    console.error(res.stdout.toString());
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function main(): number {
  const current = generate();
  if (process.argv.includes("--update")) {
    writeFileSync(snapshotPath, current);
    console.log(`sdk api: snapshot updated (${current.split("\n").length} lines)`);
    return 0;
  }
  if (!existsSync(snapshotPath)) {
    console.error("sdk api: no snapshot, run `bun run sdk:api --update`");
    return 1;
  }
  if (readFileSync(snapshotPath, "utf8") === current) {
    console.log("sdk api: unchanged");
    return 0;
  }
  showDiff(current);
  console.error("sdk api: @arise/sdk public surface changed; review the diff and run `bun run sdk:api --update` if intended");
  return 1;
}

process.exit(main());
