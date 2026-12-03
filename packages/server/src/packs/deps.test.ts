import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { E2E_TIMEOUT_MS, IntegrationTasks, RepositoryFixtures } from "./__tests__/integration-support.js";
import { type Fixture, install, makeRepo, manifestText } from "./test-support.js";

const repositories = new RepositoryFixtures();
const tasks = new IntegrationTasks();

const lib = (version: string, over: Record<string, unknown> = {}) => ({
  files: { "arise-pack.yaml": manifestText({ id: "acme/lib", version, ...over }) },
  tag: `v${version}`,
});
const app = (requires: Record<string, unknown>, over: Record<string, unknown> = {}) => ({
  files: { "arise-pack.yaml": manifestText({ id: "acme/app", requires, ...over }) },
  tag: "v1.0.0",
});

beforeAll(() => {
  repositories.define("highest", {
    "acme/lib": [lib("1.9.0"), lib("2.1.0"), lib("2.3.4"), lib("2.4.0-beta.1"), lib("3.0.0")],
    "acme/app": [app({ packs: { "acme/lib": "^2.0" } })],
  });
  repositories.define("transitive", {
    "acme/base": [{ files: { "arise-pack.yaml": manifestText({ id: "acme/base" }) }, tag: "v1.0.0" }],
    "acme/lib": [lib("1.0.0", { requires: { packs: { "acme/base": "^1" } } })],
    "acme/app": [app({ packs: { "acme/lib": "^1" } })],
  });
  repositories.define("hint", {
    "acme/mono": [{ files: { "libs/arise-pack.yaml": manifestText({ id: "acme/lib" }) }, tag: "v1.0.0" }],
    "acme/app": [app({ packs: { "acme/lib": "^1" }, sources: { "acme/lib": "github:acme/mono/libs" } })],
  });
  repositories.define("installed", {
    "acme/lib": [lib("2.0.0")],
    "acme/app": [app({ packs: { "acme/lib": "^2" } })],
  });
  repositories.define("conflict", {
    "acme/lib": [lib("1.0.0"), lib("2.0.0")],
    "acme/old": [
      { files: { "arise-pack.yaml": manifestText({ id: "acme/old", requires: { packs: { "acme/lib": "^1" } } }) }, tag: "v1.0.0" },
    ],
    "acme/app": [app({ packs: { "acme/lib": "^2" } })],
  });
  repositories.define("missing", { "acme/lib": [lib("1.0.0")], "acme/app": [app({ packs: { "acme/lib": "^5" } })] });
  repositories.define("cycle", {
    "acme/lib": [lib("1.0.0", { requires: { packs: { "acme/app": "*" } } })],
    "acme/app": [app({ packs: { "acme/lib": "^1" } })],
  });
  repositories.define("explicit-installed", {
    "acme/lib": [lib("1.0.0")],
    "acme/app": [app({}, { conflicts: { "acme/lib": "^1" } })],
  });
  repositories.define("explicit-required", {
    "acme/lib": [lib("1.0.0")],
    "acme/app": [app({ packs: { "acme/lib": "^1" } }, { conflicts: { "acme/lib": "*" } })],
  });
  repositories.define("upgrade", {
    "acme/lib": [lib("1.0.0"), lib("2.0.0")],
    "acme/app": [app({ packs: { "acme/lib": "^1" } })],
  });
  repositories.define("mismatch", {
    "acme/lib": [{ files: { "arise-pack.yaml": manifestText({ id: "acme/lib" }) }, tag: "v1.5.0" }],
    "acme/app": [app({ packs: { "acme/lib": "^1" } })],
  });
  const local = join(repositories.base("local"), "acme/mono");
  makeRepo(local, [{ files: { "arise-pack.yaml": manifestText({ id: "acme/lib", version: "1.2.0" }) } }]);
  repositories.define("local", {
    "acme/app": [
      app({
        packs: { "acme/lib": "^1" },
        sources: { "acme/lib": local },
      }),
    ],
  });
}, 90_000);

afterEach(() => tasks.idle(), E2E_TIMEOUT_MS);
afterAll(() => repositories.close());

async function inspect(f: Fixture, source = "github:acme/app@v1.0.0") {
  return f.manager.inspectAdd(f.user, source);
}

describe("dependency resolution", () => {
  test(
    "picks the highest tag that satisfies the range and ignores prereleases",
    () =>
      tasks.run(async () => {
        const f = repositories.fixture("highest");
        const inspection = await inspect(f);
        expect(inspection.packs.map((p) => `${p.id}@${p.version}`)).toEqual(["acme/lib@2.3.4", "acme/app@1.0.0"]);
        expect(inspection.packs[0]?.explicit).toBe(false);
        expect(inspection.packs[1]?.dependencies).toEqual({ "acme/lib": "2.3.4" });
      }),
    E2E_TIMEOUT_MS,
  );

  test(
    "resolves transitive dependencies",
    () =>
      tasks.run(async () => {
        const f = repositories.fixture("transitive");
        const names = (await inspect(f)).packs.map((p) => p.id).sort();
        expect(names).toEqual(["acme/app", "acme/base", "acme/lib"]);
      }),
    E2E_TIMEOUT_MS,
  );

  test(
    "uses a source hint from the manifest for packs that live in a monorepo",
    () =>
      tasks.run(async () => {
        const f = repositories.fixture("hint");
        expect((await inspect(f)).packs.map((p) => p.id)).toEqual(["acme/lib", "acme/app"]);
      }),
    E2E_TIMEOUT_MS,
  );

  test(
    "reuses an installed pack that already satisfies the range",
    () =>
      tasks.run(async () => {
        const f = repositories.fixture("installed");
        await install(f, "github:acme/lib@v2.0.0");
        const inspection = await inspect(f);
        expect(inspection.packs.map((p) => p.id)).toEqual(["acme/app"]);
        expect(inspection.packs[0]?.dependencies).toEqual({ "acme/lib": "2.0.0" });
      }),
    E2E_TIMEOUT_MS,
  );

  test(
    "reports a conflict instead of choosing when requirements cannot both hold",
    () =>
      tasks.run(async () => {
        const f = repositories.fixture("conflict");
        await install(f, "github:acme/old@v1.0.0");
        await expect(inspect(f)).rejects.toThrow(/\^1 by acme\/old@1\.0\.0.*\^2 by acme\/app@1\.0\.0|no version of acme\/lib/);
      }),
    E2E_TIMEOUT_MS,
  );

  test(
    "fails when no tag satisfies the range",
    () =>
      tasks.run(async () => {
        const f = repositories.fixture("missing");
        await expect(inspect(f)).rejects.toThrow(/no version of acme\/lib/);
      }),
    E2E_TIMEOUT_MS,
  );

  test(
    "detects dependency cycles",
    () =>
      tasks.run(async () => {
        const f = repositories.fixture("cycle");
        await expect(inspect(f)).rejects.toThrow(/dependency cycle: acme\/app -> acme\/lib -> acme\/app/);
      }),
    E2E_TIMEOUT_MS,
  );

  test(
    "honours explicit conflicts with installed and with required packs",
    () =>
      tasks.run(async () => {
        const f = repositories.fixture("explicit-installed");
        await install(f, "github:acme/lib@v1.0.0");
        await expect(inspect(f)).rejects.toThrow(/acme\/app@1\.0\.0 conflicts with acme\/lib@1\.0\.0/);
        const g = repositories.fixture("explicit-required");
        await expect(inspect(g)).rejects.toThrow(/conflicts with/);
      }),
    E2E_TIMEOUT_MS,
  );

  test(
    "an upgrade cannot break another installed pack's requirement on the root",
    () =>
      tasks.run(async () => {
        const f = repositories.fixture("upgrade");
        await install(f, "github:acme/app@v1.0.0");
        await expect(f.manager.inspectAdd(f.user, "github:acme/lib@v2.0.0")).rejects.toThrow(
          /acme\/lib is required as \^1 by acme\/app@1\.0\.0 but 2\.0\.0/,
        );
      }),
    E2E_TIMEOUT_MS,
  );

  test(
    "a dependency whose manifest does not match its tag is skipped",
    () =>
      tasks.run(async () => {
        const f = repositories.fixture("mismatch");
        await expect(inspect(f)).rejects.toThrow(/contains acme\/lib@1\.0\.0/);
      }),
    E2E_TIMEOUT_MS,
  );

  test(
    "a local dependency source is used as is",
    () =>
      tasks.run(async () => {
        const f = repositories.fixture("local");
        expect((await inspect(f)).packs.map((p) => p.version)).toEqual(["1.2.0", "1.0.0"]);
      }),
    E2E_TIMEOUT_MS,
  );
});
