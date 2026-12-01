import { afterEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { runtimeFixture } from "../scripts/runtime-fixture.js";
import { packageRuntime, runtimeVersion } from "../scripts/runtime-release.js";

interface InstallFixture {
  root: string;
  bin: string;
  archive: Uint8Array;
  name: string;
  hash: string;
  runtimeArchive: Uint8Array;
  runtimeName: string;
  runtimeManifest: string;
}

const fixtures: string[] = [];
const installer = resolve(import.meta.dir, "../scripts/install.sh");

afterEach(async () => {
  for (const root of fixtures.splice(0)) await rm(root, { recursive: true, force: true });
});

async function fixture(): Promise<InstallFixture> {
  const root = await realpath(await mkdtemp(join(tmpdir(), "arise installer fixture ")));
  fixtures.push(root);
  const stem = `arise-1.0.0-${process.platform === "darwin" ? "darwin" : "linux"}-${process.arch === "arm64" ? "arm64" : "x64"}`;
  await Promise.all(["tmp", "home", "bin", stem].map((folder) => mkdir(join(root, folder))));
  await writeFile(join(root, stem, "arise"), "#!/bin/sh\n[ \"$1\" = version ] || exit 1\nprintf 'arise fixture\\n'\n", { mode: 0o755 });
  packageRuntime(join(root, stem));
  const runtime = runtimeFixture(root);
  const name = `${stem}.tar.gz`;
  const tar = Bun.spawn(["/usr/bin/tar", "-czf", join(root, name), stem], { cwd: root, stdout: "ignore", stderr: "ignore" });
  if ((await tar.exited) !== 0) throw new Error("Unable to create installer archive fixture");
  const archive = new Uint8Array(await readFile(join(root, name)));
  return {
    root,
    bin: join(root, "bin", "arise"),
    archive,
    name,
    hash: createHash("sha256").update(archive).digest("hex"),
    runtimeArchive: new Uint8Array(await readFile(runtime.archive)),
    runtimeName: basename(runtime.archive),
    runtimeManifest: await readFile(runtime.sums, "utf8"),
  };
}

async function install(input: InstallFixture, manifest: string, options: { missing?: boolean; unsupported?: boolean } = {}) {
  let downloads = 0;
  const mirror = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      downloads += 1;
      const path = new URL(request.url).pathname;
      if (path.startsWith("/runtime/")) {
        if (path.endsWith("/SHA256SUMS")) return new Response(input.runtimeManifest);
        if (path.endsWith(`/${input.runtimeName}`)) return new Response(input.runtimeArchive);
        return new Response("fixture runtime unavailable", { status: 404 });
      }
      if (path.endsWith("/SHA256SUMS")) return new Response(manifest);
      if (!options.missing && path.endsWith(`/${input.name}`)) return new Response(input.archive);
      return new Response("fixture artifact unavailable", { status: 404 });
    },
  });
  let path = "/usr/bin:/bin";
  if (options.unsupported) {
    const fakeBin = join(input.root, "fake-bin");
    await mkdir(fakeBin);
    await writeFile(join(fakeBin, "uname"), "#!/bin/sh\nprintf 'Windows_NT\\n'\n", { mode: 0o755 });
    path = `${fakeBin}:${path}`;
  }
  try {
    const child = Bun.spawn(["/bin/sh", installer], {
      cwd: input.root,
      env: {
        HOME: join(input.root, "home"),
        TMPDIR: join(input.root, "tmp"),
        PATH: path,
        ARISE_VERSION: "1.0.0",
        ARISE_INSTALL_DIR: join(input.root, "bin"),
        ARISE_RELEASE_BASE: mirror.url.origin,
        ARISE_OPENCODE_RELEASE_BASE: `${mirror.url.origin}/runtime`,
      },
      stdout: "pipe",
      stderr: "pipe",
      timeout: 5000,
    });
    const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    return { stdout, stderr, code, downloads };
  } finally {
    await mirror.stop(true);
  }
}

test("installer verifies one local fixture checksum before replacing only its isolated executable", async () => {
  const input = await fixture();
  const result = await install(input, `${input.hash}  ${input.name}\n`);
  expect(result.code).toBe(0);
  expect(result.downloads).toBe(4);
  expect(await readFile(input.bin, "utf8")).toContain("arise fixture");
  expect(await Bun.file(join(input.root, "home", ".arise", "config.yaml")).exists()).toBe(false);
  expect(result.stdout).toContain("installed arise fixture");
  const runtime = join(input.root, "home/.local/share/arise/runtime/opencode");
  expect(await readFile(runtime, "utf8")).toContain(runtimeVersion());
  expect(await Bun.file(join(input.root, "bin/opencode")).exists()).toBe(false);
});

test("checksum mismatch and duplicate entries preserve an existing executable", async () => {
  for (const duplicate of [false, true]) {
    const input = await fixture();
    await writeFile(input.bin, "preserve-owned-fixture");
    const manifest = duplicate ? `${input.hash} ${input.name}\n${input.hash} ${input.name}\n` : `${"0".repeat(64)} ${input.name}\n`;
    const result = await install(input, manifest);
    expect(result.code).not.toBe(0);
    expect(await readFile(input.bin, "utf8")).toBe("preserve-owned-fixture");
    expect(result.stderr).toMatch(/checksum mismatch|not listed/);
  }
});

test("missing artifacts and unsupported operating systems fail before any executable install", async () => {
  const missing = await fixture();
  expect((await install(missing, "", { missing: true })).code).not.toBe(0);
  expect(await Bun.file(missing.bin).exists()).toBe(false);
  const unsupported = await fixture();
  const rejected = await install(unsupported, "", { unsupported: true });
  expect(rejected.code).not.toBe(0);
  expect(rejected.downloads).toBe(0);
  expect(rejected.stderr).toContain("unsupported operating system");
  expect(await Bun.file(unsupported.bin).exists()).toBe(false);
});
