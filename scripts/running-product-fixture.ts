import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runtimeVersion } from "./runtime-release";

export async function reservePort(): Promise<number> {
  const reservation = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response(null, { status: 503 }) });
  const port = reservation.port;
  await reservation.stop(true);
  if (port === undefined) throw new Error("fixture port unavailable");
  return port;
}

export async function prepareRuntime(root: string, osHome: string): Promise<string> {
  const directory = join(osHome, ".local", "share", "arise", "runtime");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const source = join(root, "fixture-runtime.ts");
  writeFileSync(
    source,
    `import { writeFileSync } from "node:fs";
    if (process.argv.includes("--version")) {
      process.stdout.write(${JSON.stringify(`${runtimeVersion()}\n`)});
    } else {
      const password = Bun.env["OPENCODE_SERVER_PASSWORD"];
      if (!password) throw new Error("fixture runtime requires private authentication");
      const authorization = "Basic " + Buffer.from("opencode:" + password).toString("base64");
      const port = Number(process.argv[process.argv.indexOf("--port") + 1]);
      Bun.serve({ hostname: "127.0.0.1", port, fetch(request) {
        if (request.headers.get("authorization") !== authorization) return new Response(null, { status: 401 });
        if (new URL(request.url).pathname === "/api/info") {
          writeFileSync(${JSON.stringify(join(root, "fixture-runtime-probed"))}, ${JSON.stringify(runtimeVersion())}, { mode: 0o600 });
          return Response.json({ version: ${JSON.stringify(runtimeVersion())} });
        }
        return new Response(null, { status: 503 });
      } });
    }\n`,
    { mode: 0o600 },
  );
  const child = Bun.spawn([process.execPath, "build", "--compile", source, "--outfile", join(directory, "opencode")], {
    env: { HOME: osHome, TMPDIR: root, PATH: "/usr/bin:/bin" },
    stdout: "ignore",
    stderr: "ignore",
    timeout: 30_000,
  });
  if ((await child.exited) !== 0) throw new Error("fixture runtime compilation failed");
  return directory;
}

export async function startRunningProduct(binary: string, root: string) {
  const home = join(root, "running-home");
  const osHome = join(root, "running-os-home");
  mkdirSync(home, { mode: 0o700 });
  mkdirSync(osHome, { mode: 0o700 });
  const runtimeDirectory = await prepareRuntime(root, osHome);
  const port = await reservePort();
  let webhookPort = await reservePort();
  while (webhookPort === port) webhookPort = await reservePort();
  const token = crypto.randomUUID();
  const child = Bun.spawn([binary, "daemon"], {
    cwd: osHome,
    env: {
      HOME: osHome,
      TMPDIR: root,
      PATH: `${runtimeDirectory}:/usr/bin:/bin`,
      ARISE_HOME: home,
      ARISE_PORT: String(port),
      ARISE_WEBHOOK_PORT: String(webhookPort),
      ARISE_API_TOKEN: token,
      GITHUB_TOKEN: "fixture-only-not-a-credential",
      ARISE_TUNNEL: "none",
    },
    stdout: "ignore",
    stderr: "ignore",
    timeout: 55_000,
  });
  const url = `http://127.0.0.1:${String(port)}`;
  const stop = async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
    return await child.exited;
  };
  try {
    const deadline = Date.now() + 25_000;
    while (Date.now() < deadline) {
      if (child.exitCode !== null || child.signalCode !== null) throw new Error("compiled fixture daemon exited before readiness");
      try {
        const response = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(100) });
        if (response.ok) return { url, home, token, stop };
      } catch (error) {
        if (!(error instanceof Error)) throw error;
      }
      await Bun.sleep(20);
    }
    throw new Error("compiled fixture daemon did not become ready");
  } catch (error) {
    await stop();
    throw error;
  }
}
