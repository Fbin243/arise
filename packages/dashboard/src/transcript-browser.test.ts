import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const chrome = [Bun.which("chromium"), Bun.which("google-chrome"), "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
  .find((path): path is string => path !== null && existsSync(path));

test.skipIf(chrome === undefined)("browser layout keeps the transcript pinned or anchored without scrolling the page", async () => {
  if (!chrome) throw new Error("Chrome unavailable");
  const built = await Bun.build({ entrypoints: [new URL("./transcript-browser.fixture.tsx", import.meta.url).pathname], target: "browser" });
  expect(built.success).toBe(true);
  const script = built.outputs[0];
  if (!script) throw new Error("Missing browser bundle");
  const result = Promise.withResolvers<unknown>();
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const path = new URL(request.url).pathname;
      if (path === "/result") {
        result.resolve(await request.json());
        return new Response("ok");
      }
      if (path === "/suite.js") return new Response(script, { headers: { "Content-Type": "text/javascript" } });
      return new Response('<!doctype html><html><body><script type="module" src="/suite.js"></script></body></html>', { headers: { "Content-Type": "text/html" } });
    },
  });
  const directory = await mkdtemp(join(tmpdir(), "opencode", "arise-browser-"));
  const process = Bun.spawn([chrome, "--headless", "--no-sandbox", "--disable-gpu", `--user-data-dir=${directory}`, String(server.url)], { stdout: "ignore", stderr: "ignore" });
  try {
    const response = await Promise.race([
      result.promise,
      Bun.sleep(15000).then(() => ({ error: "Browser timed out" })),
    ]);
    expect(response).toEqual({ checks: ["initial tail", "bounded large fixture", "growing output", "Earlier logs anchor", "local scrolling", "jump and follow"] });
  } finally {
    process.kill();
    await process.exited;
    await server.stop(true);
    await rm(directory, { recursive: true, force: true });
  }
}, 20000);
