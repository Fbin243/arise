import { expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startQuickTunnel, type Tunnel } from "./tunnel.js";

function dead(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    if (error instanceof Error && Reflect.get(error, "code") === "ESRCH") return true;
    throw error;
  }
}

test("tunnel output is drained and stopping terminates TERM-resistant descendants", async () => {
  const root = mkdtempSync(join(tmpdir(), "managed-tunnel-"));
  const oldHome = Bun.env["ARISE_HOME"];
  const binary = join(root, "cloudflared");
  const marker = join(root, "descendant");
  let tunnel: Tunnel | undefined;
  Bun.env["ARISE_HOME"] = join(root, "home");
  writeFileSync(
    binary,
    `#!/bin/sh
trap '' TERM
sh -c 'trap "" TERM; echo $$ > "${marker}"; exec sleep 60' &
while [ ! -f "${marker}" ]; do sleep 0.01; done
dd if=/dev/zero bs=65536 count=4 >&2
printf 'https://managed.trycloudflare.com\\n'
wait
`,
  );
  chmodSync(binary, 0o755);
  try {
    const announced: string[] = [];
    tunnel = await startQuickTunnel("http://localhost:1234", (url) => announced.push(url), binary);
    expect(announced).toEqual(["https://managed.trycloudflare.com"]);
    expect(tunnel.url).toBe("https://managed.trycloudflare.com");
    const pid = Number(readFileSync(marker, "utf8").trim());
    tunnel.stop();
    const deadline = performance.now() + 7500;
    while (!dead(pid) && performance.now() < deadline) await Bun.sleep(25);
    expect(dead(pid)).toBe(true);
  } finally {
    tunnel?.stop();
    if (existsSync(marker)) {
      const pid = Number(readFileSync(marker, "utf8").trim());
      if (!dead(pid)) process.kill(pid, "SIGKILL");
    }
    if (oldHome === undefined) delete Bun.env["ARISE_HOME"];
    else Bun.env["ARISE_HOME"] = oldHome;
    rmSync(root, { recursive: true, force: true });
  }
}, 15000);

test("tunnel startup reports failed commands without waiting on unread output", async () => {
  const root = mkdtempSync(join(tmpdir(), "managed-tunnel-"));
  const oldHome = Bun.env["ARISE_HOME"];
  Bun.env["ARISE_HOME"] = join(root, "home");
  try {
    await expect(startQuickTunnel("http://localhost", undefined, "/usr/bin/false")).rejects.toThrow("exited with 1");
  } finally {
    if (oldHome === undefined) delete Bun.env["ARISE_HOME"];
    else Bun.env["ARISE_HOME"] = oldHome;
    rmSync(root, { recursive: true, force: true });
  }
});
