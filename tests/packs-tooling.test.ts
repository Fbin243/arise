import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scaffoldPack } from "../packages/cli/src/pack-scaffold.js";
import { type Rig, E2E_TIMEOUT_MS, bootExample } from "./examples-support.js";

const rigs: Rig[] = [];
afterEach(() => {
  for (const rig of rigs.splice(0)) rig.close();
});

function git(cwd: string, ...args: string[]): string {
  const run = Bun.spawnSync(["git", ...args], {
    cwd,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "a",
      GIT_AUTHOR_EMAIL: "a@example.com",
      GIT_COMMITTER_NAME: "a",
      GIT_COMMITTER_EMAIL: "a@example.com",
      GIT_CONFIG_GLOBAL: "/dev/null",
    },
  });
  if (run.exitCode !== 0) throw new Error(run.stderr.toString());
  return run.stdout.toString().trim();
}

test("sample pack YAML carries no schema modeline that only resolves inside the arise repository", () => {
  const root = join(import.meta.dir, "..", "examples", "packs");
  const files = [...new Bun.Glob("**/*.yaml").scanSync({ cwd: root })];
  expect(files.length).toBeGreaterThan(20);
  expect(files.filter((file) => readFileSync(join(root, file), "utf8").includes("yaml-language-server"))).toEqual([]);
});

test(
  "general pack validates and runs its fake-agent scenario with a configured default model",
  async () => {
    const rig = await bootExample({ example: "general", runtimes: [], env: {}, packs: ["general"] });
    rigs.push(rig);
    const path = join(import.meta.dir, "..", "examples", "packs", "general");
    expect(await (await rig.post("/api/packs/validate", { path })).json()).toMatchObject({ ok: true, problems: [] });
    expect(await (await rig.post("/api/packs/test", { path })).json()).toMatchObject({
      ok: true,
      results: [{ name: "general-work.yaml", ok: true, failures: [] }],
    });
  },
  E2E_TIMEOUT_MS,
);

test(
  "a pack made by arise pack init validates, passes its scenario, publishes a tag and installs from that repository",
  async () => {
    const rig = await bootExample({ example: "tooling", runtimes: [], env: {}, packs: [] });
    rigs.push(rig);
    const parent = mkdtempSync(join(tmpdir(), "arise-tooling-"));
    const made = scaffoldPack(join(parent, "starter"), "acme/starter");
    const post = async (path: string, body: unknown) => (await rig.post(path, body)).json() as Promise<Record<string, unknown>>;

    expect(await post("/api/packs/validate", { path: made.dir })).toMatchObject({ ok: true, problems: [] });
    const tested = await post("/api/packs/test", { path: made.dir });
    expect(tested).toMatchObject({ ok: true, results: [{ name: "hello.yaml", ok: true, failures: [] }] });

    git(made.dir, "init", "-q", "-b", "main");
    git(made.dir, "add", "-A");
    git(made.dir, "commit", "-q", "-m", "starter");
    const published = await post("/api/packs/publish", { path: made.dir });
    expect(published).toMatchObject({ ok: true, tag: "v0.1.0", created: true });
    expect(git(made.dir, "tag")).toBe("v0.1.0");

    const inspected = await post("/api/packs/inspect", { source: `git+file://${made.dir}@v0.1.0` });
    expect(inspected["problems"]).toEqual([]);
    const done = await post("/api/packs/install", { token: inspected["token"], confirm: inspected["token"] });
    expect(done["installed"]).toEqual(["acme/starter@0.1.0"]);
    expect(rig.engine.config.base.pipeline.registries.pipelines.get("hello")?.id).toBe("acme/starter:hello");
  },
  E2E_TIMEOUT_MS,
);
