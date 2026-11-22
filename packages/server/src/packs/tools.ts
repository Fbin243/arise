import { existsSync, statSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { API_VERSION } from "@arise/sdk/plugin";
import type { QuestService } from "../app/quest-service.js";
import { HttpError } from "../app/registry-store.js";
import { MANIFEST_FILE, readManifest } from "./manifest.js";
import { type PublishResult, publishPack as publish } from "./publish.js";
import { type ScenarioResult, type ServeApi, runScenario } from "./scenario-run.js";
import { scenarioFiles } from "./scenario.js";
import { type PackValidation, validatePack } from "./validate.js";

export interface PackToolsInput {
  path: string;
  tag?: string;
  dryRun?: boolean;
}

export interface PackTestReport {
  ok: boolean;
  results: ScenarioResult[];
  problems: string[];
}

function dirOf(engine: QuestService, path: string): string {
  const dir = isAbsolute(path) ? path : resolve(engine.home ?? process.cwd(), path);
  if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new HttpError(404, `no such pack directory: ${dir}`);
  return dir;
}

function context(engine: QuestService) {
  return { set: engine.config.baseSet, inspect: { apiVersion: API_VERSION, which: (bin: string) => Bun.which(bin) } };
}

export function validatePackPath(engine: QuestService, input: PackToolsInput): PackValidation {
  return validatePack(dirOf(engine, input.path), context(engine));
}

export function publishPack(engine: QuestService, input: PackToolsInput): Promise<PublishResult> {
  return publish(dirOf(engine, input.path), {
    ...context(engine),
    ...(input.tag === undefined ? {} : { tag: input.tag }),
    ...(input.dryRun === undefined ? {} : { dryRun: input.dryRun }),
  });
}

export async function runPackTests(engine: QuestService, input: PackToolsInput, serve: ServeApi): Promise<PackTestReport> {
  const dir = dirOf(engine, input.path);
  const manifest = readManifest(dir).manifest;
  if (manifest === undefined) return { ok: false, results: [], problems: [`${MANIFEST_FILE} is missing or invalid in ${dir}`] };
  const files = scenarioFiles(dir);
  const problems = files.flatMap((file) => file.problems);
  if (files.length === 0) problems.push("tests/ has no scenario files (tests/<name>.yaml)");
  if (problems.length > 0) return { ok: false, results: [], problems };
  const results: ScenarioResult[] = [];
  for (const file of files) {
    if (file.scenario === undefined) continue;
    results.push(
      await runScenario(file.name, file.scenario, {
        serve,
        packId: manifest.id,
        options: { packs: { githubBase: engine.packOptions.githubBase ?? "https://github.com", fetch: engine.packFetch } },
        async install(home) {
          const scope = { kind: "user" as const, root: home };
          const inspection = await engine.packs.inspectAdd(scope, dir);
          engine.packs.confirm(inspection.token, inspection.token);
        },
      }),
    );
  }
  return { ok: results.every((result) => result.ok), results, problems: [] };
}
