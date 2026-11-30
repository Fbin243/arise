import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parse, stringify } from "yaml";
import { GUARDRAIL_POINTS, formatProblem, lowerGuardrail, parseGuardrail, runScript, scriptDirs } from "@arise/core";
import { GuardrailDecisionSchema } from "@arise/sdk/plugin";
import { type GuardrailListing, listGuardrails } from "../packs/guardrails.js";
import { PackError } from "../packs/tree.js";
import type { RepoRuntime } from "./config-runtime.js";
import type { QuestService } from "./quest-service.js";
import { HttpError, assertWritable, type Target } from "./registry-store.js";

const ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export interface GuardrailView {
  id: string;
  origin: string;
  path: string;
  shadowedBy: string | null;
  enabled: boolean;
  on: string[];
  run: string;
  description: string;
  problems: string[];
}

export interface GuardrailList {
  items: GuardrailView[];
  problems: string[];
}

function viewOf(listing: GuardrailListing): GuardrailView {
  const base = { id: listing.id, origin: listing.origin, path: listing.path, shadowedBy: listing.shadowedBy };
  const read = parseGuardrail(listing.path, readFileSync(listing.path, "utf8"));
  if (!read.ok) return { ...base, enabled: false, on: [], run: "", description: "", problems: read.problems.map(formatProblem) };
  const doc = read.value;
  return { ...base, enabled: doc.enabled, on: doc.on, run: doc.run, description: doc.description, problems: [] };
}

function listingsOf(engine: QuestService, repo: RepoRuntime | undefined): GuardrailListing[] {
  const packs = repo === undefined ? engine.config.basePacks : repo.packs;
  return listGuardrails(packs, engine.home, repo?.path ?? null);
}

export function guardrailList(engine: QuestService, repo: RepoRuntime | undefined): GuardrailList {
  try {
    return { items: listingsOf(engine, repo).map(viewOf), problems: [] };
  } catch (error) {
    if (error instanceof PackError) return { items: [], problems: [error.message] };
    throw error;
  }
}

function effective(views: readonly GuardrailView[], id: string): GuardrailView | undefined {
  return views.find((view) => view.id === id && view.shadowedBy === null);
}

export function guardrailGet(engine: QuestService, id: string, repo: RepoRuntime | undefined) {
  const found = effective(guardrailList(engine, repo).items, id);
  if (found === undefined) throw new HttpError(404, `unknown guardrail ${id}`);
  return { ...found, raw: readFileSync(found.path, "utf8") };
}

function guardNaming(id: string): void {
  if (id.includes(":")) {
    throw new HttpError(409, `guardrail ${id} belongs to a pack; define one of your own to override it`);
  }
  if (!ID.test(id)) throw new HttpError(400, `bad id ${id}`);
}

function pathsOf(target: Target, id: string): string[] {
  return [".yaml", ".yml"].map((ext) => join(target.dir, "guardrails", `${id}${ext}`));
}

function textOf(body: Record<string, unknown>): string {
  const value = body["value"];
  if (typeof value === "object" && value !== null && !Array.isArray(value)) return stringify(value);
  const raw = body["raw"];
  if (typeof raw !== "string") throw new HttpError(400, "body needs value (object) or raw (string)");
  return raw;
}

export interface GuardrailSaved {
  id: string;
  scope: Target["scope"];
  path: string;
  shadows: string[];
}

export function saveGuardrail(engine: QuestService, id: string, target: Target, body: Record<string, unknown>): GuardrailSaved {
  guardNaming(id);
  const text = textOf(body);
  const path = pathsOf(target, id).find((candidate) => existsSync(candidate)) ?? join(target.dir, "guardrails", `${id}.yaml`);
  const checked = parseGuardrail(path, text);
  if (!checked.ok) throw new HttpError(422, "schema validation failed", checked.problems.map(formatProblem));
  assertWritable(path);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text.endsWith("\n") ? text : `${text}\n`);
  const shadows = guardrailList(engine, target.repo)
    .items.filter((view) => view.id !== id && view.id.endsWith(`:${id}`))
    .map((view) => view.id);
  return { id, scope: target.scope, path, shadows };
}

function ownPath(target: Target, id: string): string {
  guardNaming(id);
  const found = pathsOf(target, id).find((path) => existsSync(path));
  if (found === undefined) throw new HttpError(404, `guardrail ${id} has no ${target.scope} file`);
  return found;
}

export function setGuardrailEnabled(id: string, target: Target, enabled: boolean): GuardrailSaved {
  const path = ownPath(target, id);
  const doc: unknown = parse(readFileSync(path, "utf8"));
  const record = typeof doc === "object" && doc !== null && !Array.isArray(doc) ? Object.fromEntries(Object.entries(doc)) : {};
  const text = stringify({ ...record, enabled });
  const checked = parseGuardrail(path, text);
  if (!checked.ok) throw new HttpError(422, "schema validation failed", checked.problems.map(formatProblem));
  assertWritable(path);
  writeFileSync(path, text);
  return { id, scope: target.scope, path, shadows: [] };
}

export function deleteGuardrail(id: string, target: Target): { deleted: string } {
  const path = ownPath(target, id);
  assertWritable(path);
  rmSync(path, { force: true });
  return { deleted: path };
}

export interface GuardrailTestInput {
  point?: string | undefined;
  input?: Record<string, unknown> | undefined;
  labels?: Record<string, string> | undefined;
}

export interface GuardrailTestResult {
  ok: boolean;
  applies: boolean;
  point: string;
  decision?: unknown;
  problems: string[];
}

function pointOf(requested: string | undefined, on: readonly string[]): string {
  if (requested !== undefined) return requested;
  return on[0] ?? GUARDRAIL_POINTS[0];
}

export async function testGuardrail(
  engine: QuestService,
  id: string,
  repo: RepoRuntime | undefined,
  body: GuardrailTestInput,
): Promise<GuardrailTestResult> {
  const found = effective(guardrailList(engine, repo).items, id);
  if (found === undefined) throw new HttpError(404, `unknown guardrail ${id}`);
  const read = parseGuardrail(found.path, readFileSync(found.path, "utf8"));
  if (!read.ok) return { ok: false, applies: false, point: "", problems: read.problems.map(formatProblem) };
  const def = lowerGuardrail(read.value);
  const point = pointOf(body.point, def.points);
  if (!GUARDRAIL_POINTS.some((name) => name === point)) {
    throw new HttpError(400, `point must be one of ${GUARDRAIL_POINTS.join(", ")}`);
  }
  const labels = body.labels ?? {};
  const applies = def.points.some((name) => name === point) && Object.entries(def.labels).every(([key, value]) => labels[key] === value);
  const result = await runScript(
    engine.ports.script,
    def,
    {
      kind: "guardrail",
      dirs: scriptDirs(found.path, engine.home),
      cwd: repo?.path ?? engine.home ?? process.cwd(),
      home: engine.home,
      key: (name) => engine.env(name),
    },
    { point, input: body.input ?? {}, quest: { id: "test" }, step: { id: "test" } },
  );
  if (result.kind === "failed") return { ok: false, applies, point, problems: [result.detail] };
  if (result.kind !== "json") return { ok: false, applies, point, problems: ["expected a decision object"] };
  const decision = GuardrailDecisionSchema.safeParse(result.value);
  if (!decision.success) return { ok: false, applies, point, problems: [decision.error.message] };
  return { ok: true, applies, point, decision: decision.data, problems: [] };
}
