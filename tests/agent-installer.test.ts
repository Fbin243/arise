import { afterEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { runtimeFixture } from "../scripts/runtime-fixture.js";
import { packageRuntime } from "../scripts/runtime-release.js";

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
const installerTimeout = 60_000;
const testTimeout = 90_000;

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
  let executablePath = "/usr/bin:/bin";
  if (options.unsupported) {
    const fakeBin = join(input.root, "fake-bin");
    await mkdir(fakeBin);
    await writeFile(join(fakeBin, "uname"), "#!/bin/sh\nprintf 'Windows_NT\\n'\n", { mode: 0o755 });
    executablePath = `${fakeBin}:${executablePath}`;
  }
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
  try {
    const child = Bun.spawn(["/bin/sh", installer], {
      cwd: input.root,
      env: {
        HOME: join(input.root, "home"),
        TMPDIR: join(input.root, "tmp"),
        PATH: executablePath,
        ARISE_VERSION: "1.0.0",
        ARISE_INSTALL_DIR: join(input.root, "bin"),
        ARISE_RELEASE_BASE: mirror.url.origin,
        ARISE_OPENCODE_RELEASE_BASE: `${mirror.url.origin}/runtime`,
      },
      stdout: "pipe",
      stderr: "pipe",
      timeout: installerTimeout,
      killSignal: "SIGKILL",
    });
    const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    if (child.signalCode !== null) {
      throw new Error(`Installer terminated by ${child.signalCode} after ${downloads} requests\nstdout: ${stdout}\nstderr: ${stderr}`);
    }
    return { stdout, stderr, code, downloads };
  } finally {
    await mirror.stop(true);
  }
}

test(
  "installer verifies one local fixture checksum before replacing only its isolated executable",
  async () => {
    const input = await fixture();
    const result = await install(input, `${input.hash}  ${input.name}\n`);
    expect(result).toMatchObject({ code: 0, downloads: 4, stdout: expect.stringContaining("installed arise fixture") });
    expect(await readFile(input.bin, "utf8")).toContain("arise fixture");
    expect(await Bun.file(join(input.root, "home", ".arise", "config.yaml")).exists()).toBe(false);
    const runtime = join(input.root, "home/.local/share/arise/runtime/opencode");
    expect(await Bun.file(runtime).exists()).toBe(true);
    expect(await Bun.file(join(input.root, "bin/opencode")).exists()).toBe(false);
  },
  testTimeout,
);

test.each(["mismatch", "duplicate"] as const)(
  "checksum %s preserves an existing executable",
  async (failure) => {
    const input = await fixture();
    await writeFile(input.bin, "preserve-owned-fixture");
    const entry = `${input.hash} ${input.name}\n`;
    const manifest = failure === "duplicate" ? entry.repeat(2) : `${"0".repeat(64)} ${input.name}\n`;
    const result = await install(input, manifest);
    const message = failure === "duplicate" ? "not listed in SHA256SUMS" : "checksum mismatch";
    expect(result).toMatchObject({ code: 1, downloads: 2, stderr: expect.stringContaining(message) });
    expect(await readFile(input.bin, "utf8")).toBe("preserve-owned-fixture");
  },
  testTimeout,
);

test(
  "missing artifacts fail before any executable install",
  async () => {
    const input = await fixture();
    const result = await install(input, "", { missing: true });
    expect(result).toMatchObject({ code: 1, downloads: 1, stderr: expect.stringContaining("cannot download") });
    expect(await Bun.file(input.bin).exists()).toBe(false);
  },
  testTimeout,
);

test(
  "unsupported operating systems fail before downloading any artifacts",
  async () => {
    const input = await fixture();
    const result = await install(input, "", { unsupported: true });
    expect(result).toMatchObject({ code: 1, downloads: 0, stderr: expect.stringContaining("unsupported operating system: Windows_NT") });
    expect(await Bun.file(input.bin).exists()).toBe(false);
  },
  testTimeout,
);
