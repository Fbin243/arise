import { existsSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";
import {
  caps,
  defineAction,
  outcome,
  type ActionDefinition,
  type ActionResult,
  type Capability,
  type StepContext,
} from "@arise/sdk/plugin";
import { kernel } from "../exec/kernel-cap.js";
import { type ManifestScript, runManifestV2 } from "./manifest-run.js";
import type { Layer } from "../registry/load.js";
import { ConceptFileError, readActionFile } from "../registry/concept-file.js";
import type { z } from "zod";
import { ACTION_ID, type ActionFile, ActionFileSchema } from "../registry/schemas/action.js";
import { lowerScript } from "../registry/schemas/script.js";
import { recordOf, resolveRun } from "../script/protocol.js";
import { jsonSchema } from "./json-schema.js";
import { parseSource, problemAt } from "../registry/yaml-source.js";
import { readFileSync } from "node:fs";

const CAPABILITIES: ReadonlyMap<string, Capability<unknown>> = new Map([...Object.values(caps), kernel].map((cap) => [cap.id, cap]));

export type ActionManifest = z.input<typeof ActionFileSchema> & { id: string };

export function manifestAction(input: ActionManifest): ActionDefinition {
  const manifest: ActionFile & { id: string } = { ...ActionFileSchema.parse(input), id: input.id };
  if (!ACTION_ID.test(manifest.id)) throw new Error(`action id "${manifest.id}" must look like acme.seo-score (namespace.name)`);
  const script = lowerScript(manifest.run, manifest);
  const requires = manifest.requires.map((id) => {
    const cap = CAPABILITIES.get(id);
    if (cap === undefined) throw new Error(`action ${manifest.id}: unknown capability ${id}`);
    return cap;
  });
  const granted = new Set([...requires.map((cap) => cap.id), caps.scripts.id]);
  return defineAction({
    id: manifest.id,
    options: jsonSchema(manifest.with),
    outputs: jsonSchema(manifest.outputs),
    requires: [...requires, caps.scripts],
    parallelSafe: manifest.parallelSafe,
    async run(ctx) {
      if (manifest.protocol === 2) return await runManifestV2(ctx, script, granted);
      return await runLegacy(ctx, manifest.id, script);
    },
  });
}

async function runLegacy(ctx: StepContext, id: string, script: ManifestScript): Promise<ActionResult> {
  const result = await ctx.use(caps.scripts).run({
    run: script.run,
    args: script.args,
    env: script.env,
    timeoutSec: script.timeoutSec,
    cwd: ctx.quest.workdir ?? ctx.quest.repoPath ?? process.cwd(),
    input: { params: ctx.with, quest: ctx.quest, facts: ctx.facts.all(), steps: ctx.steps },
  });
  if (result.kind === "failed") return outcome("fail", result.detail);
  if (result.kind !== "json") throw new Error(`action ${id}: expected structured script output`);
  const value = result.value;
  const kind = value["outcome"] ?? "success";
  if (kind !== "success" && kind !== "fail" && kind !== "revise" && kind !== "wait" && kind !== "halt") {
    throw new Error(`action ${id}: invalid outcome ${String(kind)}`);
  }
  return outcome(kind, typeof value["detail"] === "string" ? value["detail"] : "", recordOf(value["outputs"]));
}

function actionFromFile(path: string, root: string): ActionDefinition {
  const read = readActionFile(path);
  if (!read.ok) throw new ConceptFileError(read.problems);
  const id = basename(path).replace(/\.ya?ml$/, "");
  const { source } = parseSource(path, readFileSync(path, "utf8"));
  if (read.value.id !== undefined && read.value.id !== id) {
    throw new ConceptFileError([problemAt(source, ["id"], `id "${read.value.id}" must match the file name "${id}"`)]);
  }
  const run = resolveRun(read.value.run, [join(root, "scripts")]);
  try {
    return manifestAction({ ...read.value, id, run });
  } catch (error) {
    throw new ConceptFileError([problemAt(source, [], error instanceof Error ? error.message : String(error))]);
  }
}

export function loadActionManifests(layers: Layer[]): ActionDefinition[] {
  const actions = new Map<string, ActionDefinition>();
  for (const layer of layers) {
    const root = join(layer.dir, "actions");
    if (!existsSync(root)) continue;
    for (const file of readdirSync(root)
      .filter((name) => /\.ya?ml$/.test(name))
      .sort()) {
      const path = join(root, file);
      const action = actionFromFile(path, layer.dir);
      actions.set(action.id, action);
    }
  }
  return [...actions.values()];
}

export function manifestSchemas(layers: Layer[]): Array<{ id: string; with: Record<string, unknown> }> {
  const out = new Map<string, { id: string; with: Record<string, unknown> }>();
  for (const layer of layers) {
    const root = join(layer.dir, "actions");
    if (!existsSync(root)) continue;
    for (const file of readdirSync(root).filter((name) => /\.ya?ml$/.test(name))) {
      const read = readActionFile(join(root, file));
      const id = basename(file).replace(/\.ya?ml$/, "");
      if (read.ok && ACTION_ID.test(id)) out.set(id, { id, with: read.value.with });
    }
  }
  return [...out.values()];
}
