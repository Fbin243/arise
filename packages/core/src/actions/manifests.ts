import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { caps, defineAction, outcome, type ActionDefinition, type Capability } from "@arise/sdk/plugin";
import { parse } from "yaml";
import { z } from "zod";
import type { Layer } from "../registry/load.js";
import { ScriptFieldsSchema } from "../registry/script-fields.js";
import { recordOf, resolveRun } from "../script/protocol.js";
import { jsonSchema } from "./json-schema.js";

const ManifestSchema = ScriptFieldsSchema.extend({
  id: z.string().regex(/^[a-z][a-z0-9-]*[./][a-z0-9.-]+$/),
  options: z.record(z.unknown()),
  outputs: z.record(z.unknown()),
  requires: z.array(z.string()).default([]),
  parallelSafe: z.boolean().default(false),
});

const CAPABILITIES: ReadonlyMap<string, Capability<unknown>> = new Map(Object.values(caps).map((cap) => [cap.id, cap]));

export function manifestAction(input: unknown): ActionDefinition {
  const manifest = ManifestSchema.parse(input);
  const requires = manifest.requires.map((id) => {
    const cap = CAPABILITIES.get(id);
    if (cap === undefined) throw new Error(`action ${manifest.id}: unknown capability ${id}`);
    return cap;
  });
  return defineAction({
    id: manifest.id,
    options: jsonSchema(manifest.options),
    outputs: jsonSchema(manifest.outputs),
    requires: [...requires, caps.scripts],
    parallelSafe: manifest.parallelSafe,
    async run(ctx) {
      const result = await ctx.use(caps.scripts).run({
        run: manifest.run,
        args: manifest.args,
        env: manifest.env,
        timeoutSec: manifest.timeoutSec,
        cwd: ctx.quest.workdir ?? ctx.quest.repoPath ?? process.cwd(),
        input: { params: ctx.with, quest: ctx.quest, facts: ctx.facts.all(), steps: ctx.steps },
      });
      if (result.kind === "failed") return outcome("fail", result.detail);
      if (result.kind !== "json") throw new Error(`action ${manifest.id}: expected structured script output`);
      const value = result.value;
      const kind = value["outcome"] ?? "success";
      if (kind !== "success" && kind !== "fail" && kind !== "revise" && kind !== "wait" && kind !== "halt") {
        throw new Error(`action ${manifest.id}: invalid outcome ${String(kind)}`);
      }
      return outcome(kind, typeof value["detail"] === "string" ? value["detail"] : "", recordOf(value["outputs"]));
    },
  });
}

export function loadActionManifests(layers: Layer[]): ActionDefinition[] {
  const actions = new Map<string, ActionDefinition>();
  for (const layer of layers) {
    const root = join(layer.dir, "actions");
    if (!existsSync(root)) continue;
    for (const file of readdirSync(root)
      .filter((name) => /\.ya?ml$/.test(name))
      .sort()) {
      const raw: unknown = parse(readFileSync(join(root, file), "utf8"));
      const input = recordOf(raw);
      const run = typeof input["run"] === "string" ? resolveRun(input["run"], [join(layer.dir, "scripts")]) : input["run"];
      const action = manifestAction({ id: basename(file).replace(/\.ya?ml$/, ""), ...input, run });
      actions.set(action.id, action);
    }
  }
  return [...actions.values()];
}
