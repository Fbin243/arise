import { procName } from "@arise/adapters";
import { spawn, type ChildProcess } from "node:child_process";

export interface Tunnel {
  url: string;
  stop(): void;
}

export function startQuickTunnel(localUrl: string, onUrl?: (url: string) => void, bin = "cloudflared"): Promise<Tunnel> {
  return new Promise((resolve, reject) => {
    const child: ChildProcess = spawn(bin, ["tunnel", "--url", localUrl, "--no-autoupdate"], {
      argv0: procName("tunnel"),
      stdio: ["ignore", "pipe", "pipe"],
    });
    let found = false;
    const scan = (buf: Buffer) => {
      const m = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/.exec(buf.toString());
      if (m && !found) {
        found = true;
        onUrl?.(m[0]);
        resolve({ url: m[0], stop: () => child.kill() });
      }
    };
    child.stdout?.on("data", scan);
    child.stderr?.on("data", scan);
    child.on("error", reject);
    child.on("exit", (code) => {
      if (!found) reject(new Error(`cloudflared exited with ${code}`));
    });
  });
}
