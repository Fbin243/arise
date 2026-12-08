import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../../packages/cli/src/main.ts", import.meta.url));
const systemPath = "/usr/bin:/bin:/usr/sbin:/sbin";
const commandTimeoutMs = 30_000;

export const onboardingConfig = [
  "configVersion: 1",
  "modules:",
  "  github: { enabled: false }",
  "  telegram: { enabled: false }",
  "  router: { enabled: false }",
  "  code: { enabled: false }",
  "  repo: { enabled: false }",
  "",
].join("\n");

export const onboardingPipeline = {
  id: "setup-smoke",
  description: "Verify local facts without provider calls.",
  steps: [
    {
      id: "record",
      uses: "facts.set",
      with: { values: { "setup.verified": true, "setup.message": "Local deterministic smoke completed." } },
    },
  ],
};

export interface OnboardingFixture {
  command: readonly string[];
  root: string;
  home: string;
  existingConfig: string;
  ariseHome: string;
  token: string;
  env: Record<string, string>;
  port: number;
  webhookPort: number;
  child: ReturnType<typeof Bun.spawn>;
}

async function ports(): Promise<[number, number]> {
  const first = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response(null, { status: 503 }) });
  const second = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response(null, { status: 503 }) });
  const result = [first.port, second.port];
  await Promise.all([first.stop(true), second.stop(true)]);
  const [main, webhook] = result;
  if (main === undefined || webhook === undefined || main === 7777 || webhook === 7778) throw new Error("invalid isolated ports");
  return [main, webhook];
}

async function seedOnboarding(ariseHome: string, files: Readonly<Record<string, string>>): Promise<void> {
  for (const [path, content] of Object.entries(files)) {
    const target = join(ariseHome, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, content);
  }
}

export async function startOnboarding(
  command: readonly string[] = [process.execPath, cli],
  files: Readonly<Record<string, string>> = {},
): Promise<OnboardingFixture> {
  if (Bun.which("opencode", { PATH: systemPath }) !== null || Bun.which("gh", { PATH: systemPath }) !== null)
    throw new Error("isolated system PATH unexpectedly contains an optional integration client");
  const root = await realpath(await mkdtemp(join(tmpdir(), "arise onboarding ")));
  const home = join(root, "home");
  const ariseHome = join(root, "verification");
  const existingConfig = join(home, ".arise/config.yaml");
  const [port, webhookPort] = await ports();
  await Promise.all(
    [join(home, ".arise"), join(home, "xdg-config"), join(home, "gh"), ariseHome, join(root, "tmp"), join(root, "cwd")].map((path) =>
      mkdir(path, { recursive: true }),
    ),
  );
  await Promise.all([writeFile(existingConfig, onboardingConfig), writeFile(join(ariseHome, "config.yaml"), onboardingConfig)]);
  try {
    await seedOnboarding(ariseHome, files);
  } catch (error) {
    await rm(root, { recursive: true, force: true });
    throw error;
  }
  const env = {
    HOME: home,
    XDG_CONFIG_HOME: join(home, "xdg-config"),
    XDG_DATA_HOME: join(home, "xdg-data"),
    XDG_STATE_HOME: join(home, "xdg-state"),
    XDG_CACHE_HOME: join(home, "xdg-cache"),
    GH_CONFIG_DIR: join(home, "gh"),
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    PATH: systemPath,
    TMPDIR: join(root, "tmp"),
    ARISE_HOME: ariseHome,
    ARISE_API_TOKEN: "isolated-onboarding-token",
    ARISE_HOST: "127.0.0.1",
    ARISE_PORT: String(port),
    ARISE_WEBHOOK_PORT: String(webhookPort),
    ARISE_TUNNEL: "none",
  };
  const child = Bun.spawn([...command, "daemon"], {
    cwd: join(root, "cwd"),
    env,
    stdin: "ignore",
    stdout: "ignore",
    stderr: "ignore",
  });
  return { command, root, home, existingConfig, ariseHome, token: env.ARISE_API_TOKEN, env, port, webhookPort, child };
}

export async function stopOnboarding(fixture: OnboardingFixture): Promise<boolean> {
  if (fixture.child.exitCode === null && fixture.child.signalCode === null) fixture.child.kill("SIGTERM");
  const timer = setTimeout(() => {
    if (fixture.child.exitCode === null && fixture.child.signalCode === null) fixture.child.kill("SIGKILL");
  }, 7000);
  try {
    await fixture.child.exited;
    return !(await Bun.file(join(fixture.ariseHome, "state/daemon.pid")).exists());
  } finally {
    clearTimeout(timer);
    await rm(fixture.root, { recursive: true, force: true });
  }
}

export async function api(fixture: OnboardingFixture, path: string, body?: unknown) {
  const token = fixture.token;
  return fetch(`http://127.0.0.1:${fixture.port}/api${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(2000),
    redirect: "error",
  });
}

export async function ready(fixture: OnboardingFixture): Promise<void> {
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    if (fixture.child.exitCode !== null || fixture.child.signalCode !== null)
      throw new Error("owned source daemon exited before readiness");
    try {
      const response = await api(fixture, "/status");
      if (response.ok) {
        const pid = await readFile(join(fixture.ariseHome, "state/daemon.pid"), "utf8");
        if (pid.trim() === String(fixture.child.pid)) return;
        throw new Error("owned source daemon PID mismatch");
      }
      if (response.status !== 503) throw new Error(`owned source daemon readiness returned ${response.status}`);
    } catch (error) {
      readinessError(error);
    }
    await Bun.sleep(50);
  }
  throw new Error("owned source daemon exceeded readiness deadline");
}

function readinessError(error: unknown): void {
  if (!(error instanceof Error)) throw error;
  if (!("code" in error) && error.name !== "TimeoutError") throw error;
}

export async function commandOutput(command: string[], cwd: string, env: Record<string, string>, timeout = commandTimeoutMs) {
  const child = Bun.spawn(command, {
    cwd,
    env,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    timeout,
    killSignal: "SIGKILL",
  });
  const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  if (child.signalCode !== null) {
    throw new Error(`Command ${command.join(" ")} terminated by ${child.signalCode}: ${stderr}`);
  }
  return { stdout, stderr, code };
}

export async function cliStatus(fixture: OnboardingFixture) {
  const output = await commandOutput([...fixture.command, "system", "status", "--json"], join(fixture.root, "cwd"), fixture.env);
  if (output.code !== 0) throw new Error(`System status exited with code ${output.code}: ${output.stderr}`);
  try {
    const body: unknown = JSON.parse(output.stdout);
    return { ...output, body };
  } catch (error) {
    throw new Error(`System status did not return valid JSON: ${output.stderr}`, { cause: error });
  }
}
