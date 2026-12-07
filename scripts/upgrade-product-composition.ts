import { cpSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { generateSigningKey, signManifest } from "../packages/server/src/upgrade/signing.ts";
import { MANIFEST_FILE, SIGNATURE_FILE, serializeManifest } from "../packages/server/src/upgrade/metadata.ts";
import { buildSignedProductFixture } from "./signed-product-fixture.ts";
import { composeSchemaCandidate, composeSlowWorkerStart, composeWalExit } from "./upgrade-schema-composition.ts";

const repository = resolve(import.meta.dir, "..");

function replace(path: string, before: string, after: string): void {
  const text = readFileSync(path, "utf8");
  if (!text.includes(before)) throw new Error(`fixture composition boundary changed: ${path}`);
  writeFileSync(path, text.replace(before, after));
}

function snapshot(root: string): string {
  const source = join(root, "source");
  mkdirSync(source, { mode: 0o700 });
  for (const name of ["packages", "defaults"]) {
    cpSync(join(repository, name), join(source, name), {
      recursive: true,
      filter: (path) => !path.includes("/src-tauri/target") && !path.includes("/dist/"),
      verbatimSymlinks: true,
    });
  }
  for (const name of ["package.json", "tsconfig.base.json"]) cpSync(join(repository, name), join(source, name));
  symlinkSync(join(repository, "node_modules"), join(source, "node_modules"));
  return source;
}

function setVersion(source: string, version: string): void {
  for (const name of ["package.json", "packages/server/package.json", "packages/cli/package.json"]) {
    const path = join(source, name);
    const value: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (typeof value !== "object" || value === null) throw new Error("fixture package is not an object");
    writeFileSync(path, JSON.stringify({ ...value, version }));
  }
}

function composeSource(source: string, releases: string): void {
  const dir = join(source, "packages/server/src/upgrade");
  replace(
    join(dir, "service.ts"),
    'import { ReleaseCatalog, type ReleaseInfo, type ReleaseSource, createGithubSource } from "./releases.js";',
    'import { ReleaseCatalog, type ReleaseInfo, type ReleaseSource } from "./releases.js";\nimport { fixtureSource as createGithubSource } from "./fixture-source.ts";',
  );
  replace(
    join(source, "packages/server/src/boot/upgrade.ts"),
    "windowMs: 30_000,",
    'windowMs: d.vars["ARISE_FIXTURE_POSTCOMMIT_FAULT"] === "1" ? 30_000 : 2000,\n    workerWaitMs: 45_000,',
  );
  writeFileSync(
    join(dir, "fixture-source.ts"),
    `import { readFileSync, appendFileSync } from "node:fs";
import { join } from "node:path";
export function fixtureSource() {
  const root = ${JSON.stringify(releases)};
  return {
    async list() {
      appendFileSync(join(root, "requests"), "list\\n");
      return { status: "ok", etag: undefined, releases: JSON.parse(readFileSync(join(root, "catalog.json"), "utf8")) };
    },
    async download(asset, maxBytes) {
      if (!/^[a-zA-Z0-9._-]+$/.test(asset.name)) throw new Error("invalid fixture asset");
      appendFileSync(join(root, "requests"), asset.name + "\\n");
      const bytes = readFileSync(join(root, asset.name));
      if (bytes.length > maxBytes) throw new Error("fixture download exceeds cap");
      return bytes;
    }
  };
}\n`,
  );
}

export async function buildUpgradeProducts(
  root: string,
  crossSchema = false,
  targetPlatform?: Parameters<typeof buildSignedProductFixture>[2],
) {
  const source = snapshot(root);
  const releases = join(root, "transport");
  mkdirSync(releases, { mode: 0o700 });
  const key = generateSigningKey("ephemeral-product-test");
  composeSource(source, releases);
  writeFileSync(
    join(source, "packages/server/src/upgrade/trust.ts"),
    `export const TRUSTED_RELEASE_KEYS = ${JSON.stringify([key.trusted])};\n`,
  );
  setVersion(source, "0.9.0");
  if (crossSchema) {
    composeWalExit(source, root);
    composeSlowWorkerStart(source);
  }
  const oldRoot = join(root, "old");
  mkdirSync(oldRoot);
  const old = await buildSignedProductFixture(oldRoot, source, targetPlatform);
  if (crossSchema) composeSchemaCandidate(source, root);
  setVersion(source, "1.0.0");
  replace(
    join(source, "packages/server/src/upgrade/readiness.ts"),
    'import { checkDatabaseFile } from "@arise/core";',
    'import { checkDatabaseFile } from "@arise/core";\nimport { existsSync, writeFileSync } from "node:fs";\nimport { dirname, join } from "node:path";',
  );
  replace(
    join(source, "packages/server/src/upgrade/readiness.ts"),
    "const db = integrity(input.dbPath);",
    `const db = integrity(input.dbPath);\nif (existsSync(${JSON.stringify(join(root, "candidate-unhealthy"))})) writeFileSync(join(dirname(input.dbPath), "state", "candidate-mutation"), "fixture-candidate-state");`,
  );
  replace(
    join(source, "packages/server/src/upgrade/readiness.ts"),
    "integrity: db.integrity,",
    `integrity: existsSync(${JSON.stringify(join(root, "candidate-unhealthy"))}) ? "fixture-injected-health-failure" : db.integrity,`,
  );
  const newRoot = join(root, "new");
  mkdirSync(newRoot);
  const target = await buildSignedProductFixture(newRoot, source, targetPlatform);
  if (crossSchema) target.manifest.schemaIndex += 2;
  cpSync(target.archive, join(releases, target.asset.name));
  const bytes = serializeManifest(target.manifest);
  writeFileSync(join(releases, MANIFEST_FILE), bytes);
  writeFileSync(join(releases, SIGNATURE_FILE), signManifest(bytes, key.privateKeyPem, key.trusted.keyId));
  writeFileSync(
    join(releases, "catalog.json"),
    JSON.stringify([
      {
        tag: target.manifest.tag,
        version: target.version,
        prerelease: false,
        publishedAt: null,
        notesUrl: "https://example.invalid/fixture-only",
        assets: [MANIFEST_FILE, SIGNATURE_FILE, target.asset.name].map((name) => ({
          name,
          size: readFileSync(join(releases, name)).length,
          url: `https://example.invalid/${name}`,
        })),
      },
    ]),
  );
  return { old, target, releases, fault: join(root, "candidate-unhealthy") };
}
