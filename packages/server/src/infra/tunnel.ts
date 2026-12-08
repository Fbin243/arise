import { procName } from "@arise/adapters";
import { spawnManaged } from "@arise/sdk/managed-process";

export interface Tunnel {
  url: string;
  stop(): void;
}

export async function startQuickTunnel(localUrl: string, onUrl?: (url: string) => void, bin = "cloudflared"): Promise<Tunnel> {
  const child = await spawnManaged([bin, "tunnel", "--url", localUrl, "--no-autoupdate"], { argv0: procName("tunnel") });
  await child.stdin.end();
  return new Promise((resolve, reject) => {
    let found = false;
    let tail = "";
    const scan = (buf: Uint8Array) => {
      tail = (tail + new TextDecoder().decode(buf)).slice(-4096);
      const m = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/.exec(tail);
      if (m && !found) {
        found = true;
        onUrl?.(m[0]);
        resolve({ url: m[0], stop: () => child.kill() });
      }
    };
    const drain = (stream: ReadableStream<Uint8Array>) => stream.pipeTo(new WritableStream({ write: scan }));
    void Promise.all([child.exited, drain(child.stdout), drain(child.stderr)]).then(
      ([code]) => {
        if (!found) reject(new Error(`cloudflared exited with ${code}`));
      },
      (error: unknown) => {
        child.kill();
        reject(error);
      },
    );
  });
}
