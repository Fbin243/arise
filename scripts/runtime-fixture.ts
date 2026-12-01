import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runtimeVersion } from "./runtime-release";

export function runtimeFixture(
  base: string,
  version = runtimeVersion(),
  os = process.platform === "darwin" ? "darwin" : "linux",
): { archive: string; sums: string } {
  const staging = join(base, "runtime staging");
  const out = join(base, `v${runtimeVersion()}`);
  mkdirSync(staging, { recursive: true });
  mkdirSync(out, { recursive: true });
  const binary = join(staging, "opencode");
  writeFileSync(binary, `#!/bin/sh\nprintf '%s\\n' '${version}'\n`);
  chmodSync(binary, 0o755);
  const arch = process.arch === "arm64" ? "arm64" : "x64-baseline";
  const extension = os === "darwin" ? "zip" : "tar.gz";
  const name = `opencode-${os}-${arch}.${extension}`;
  const archive = join(out, name);
  const packed = Bun.spawnSync(os === "darwin" ? ["zip", "-q", archive, "opencode"] : ["tar", "-czf", archive, "opencode"], {
    cwd: staging,
  });
  if (packed.exitCode !== 0) throw new Error(packed.stderr.toString());
  const digest = new Bun.CryptoHasher("sha256").update(readFileSync(archive)).digest("hex");
  const sums = join(out, "SHA256SUMS");
  writeFileSync(sums, `${digest}  ${name}\n`);
  return { archive, sums };
}
