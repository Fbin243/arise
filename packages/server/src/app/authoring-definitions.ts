import { checkDoc, CONCEPT_SCHEMAS, formatProblem, parseSource } from "@arise/core";
import { stringify } from "yaml";
import { atomicAuthoring, authoringPath, DEFINITION_BYTES, readAuthoring, removeAuthoring, type AuthoringRef } from "./authoring-files.js";
import type { QuestService } from "./quest-service.js";
import { HttpError, snapshot, type Target } from "./registry-store.js";

export type DefinitionKind = "actions" | "events" | "watchers";
export type DefinitionRef = AuthoringRef & { folder: DefinitionKind };
export type DefinitionInput = { raw: string; value?: never } | { value: Record<string, unknown>; raw?: never };

function checkedDefinition(ref: DefinitionRef, raw: string): Record<string, unknown> {
  if (Buffer.byteLength(raw, "utf8") > DEFINITION_BYTES) throw new HttpError(413, "definition exceeds byte limit");
  const path = authoringPath(ref);
  const parsed = parseSource(path, raw);
  if (parsed.problems.length > 0) throw new HttpError(422, "invalid definition YAML", parsed.problems.map(formatProblem));
  const checked = checkDoc(CONCEPT_SCHEMAS[ref.folder], parsed.source.value, { source: parsed.source });
  if (!checked.ok) throw new HttpError(422, "invalid definition", checked.problems.map(formatProblem));
  const value = checked.value;
  if (value.id !== undefined && value.id !== ref.id) throw new HttpError(422, "definition id must match the exact file id");
  if (ref.folder === "actions" && !/^[a-z][a-z0-9-]*\.[a-z0-9.-]+$/.test(ref.id))
    throw new HttpError(422, "action id needs a dot namespace");
  return Object.fromEntries(Object.entries(value));
}

export function getDefinition(ref: DefinitionRef) {
  const file = readAuthoring(ref);
  return {
    id: ref.id,
    kind: ref.folder,
    scope: ref.target.scope,
    raw: file.content,
    value: checkedDefinition(ref, file.content),
    bytes: file.bytes,
  };
}

function problems(engine: QuestService, target: Target): Set<string> {
  const contexts = target.scope === "project" ? [target.repo] : [undefined, ...engine.config.repos.values()];
  return new Set(contexts.flatMap((repo) => snapshot(engine, repo).problems));
}

function previousFile(ref: AuthoringRef): ReturnType<typeof readAuthoring> | undefined {
  try {
    return readAuthoring(ref);
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) return undefined;
    throw error;
  }
}

function restore(ref: AuthoringRef, previous: ReturnType<typeof previousFile>): void {
  if (previous === undefined) removeAuthoring(ref);
  else atomicAuthoring(ref, previous.content, previous.executable);
}

function changeDefinition(engine: QuestService, ref: DefinitionRef, raw: string | undefined): string[] {
  const before = problems(engine, ref.target);
  const previous = previousFile(ref);
  if (raw === undefined) removeAuthoring(ref);
  else atomicAuthoring(ref, raw, false);
  try {
    const added = [...problems(engine, ref.target)].filter((problem) => !before.has(problem));
    if (added.length > 0) throw new HttpError(422, "definition validation failed", added);
    return engine.reloadAll();
  } catch (error) {
    restore(ref, previous);
    if (error instanceof HttpError) throw error;
    throw new HttpError(422, "definition validation failed", [error instanceof Error ? error.message : String(error)]);
  }
}

export function saveDefinition(engine: QuestService, ref: DefinitionRef, input: DefinitionInput) {
  const raw = input.raw ?? stringify(input.value);
  checkedDefinition(ref, raw);
  const reloadProblems = changeDefinition(engine, ref, raw);
  return { ok: true, id: ref.id, scope: ref.target.scope, bytes: Buffer.byteLength(raw, "utf8"), reloadProblems };
}

export function deleteDefinition(engine: QuestService, ref: DefinitionRef) {
  const reloadProblems = changeDefinition(engine, ref, undefined);
  return { ok: true, id: ref.id, scope: ref.target.scope, reloadProblems };
}
