import { type ApiClient, type Data, unwrap } from "@arise/client";
import { http } from "./api";
import { asString, asStrings, isRecord } from "./json";

type Workdir = ApiClient["api"]["quests"][":id"]["workdir"];

export type ChangesView = Data<Workdir["changes"]["$get"]>;
export type GitChanges = Extract<ChangesView, { vcs: true }>;
export type FileChange = GitChanges["files"][number];
export type TreeView = Data<Workdir["tree"]["$get"]>;
export type TreeEntry = Extract<TreeView, { available: true }>["entries"][number];
export type FilePatch = Data<Workdir["diff"]["$get"]>;
export type DiffHunk = FilePatch["hunks"][number];
export type DiffLine = DiffHunk["lines"][number];
export type FileContent = Data<Workdir["file"]["$get"]>;
export type ContentRev = "work" | "head" | "base";
export type RevertBody = Parameters<Workdir["revert"]["$post"]>[0]["json"];

export interface DiffOptions {
  from: string | null;
  context: number;
  ignoreWhitespace: boolean;
  range?: string | undefined;
}

export type RestoreResult =
  | { kind: "done"; snapshot: string; paths: string[] }
  | { kind: "pause"; message: string }
  | { kind: "confirm"; deletes: string[] }
  | { kind: "stale"; message: string }
  | { kind: "conflict"; message: string };

function workdir(): Workdir {
  return http().api.quests[":id"].workdir;
}

export function conflictOf(body: unknown): RestoreResult {
  const value = isRecord(body) ? body : {};
  const message = asString(value["error"], "the request conflicts with the workdir");
  if (value["needsPause"] === true) return { kind: "pause", message };
  if (value["needsConfirm"] === true) return { kind: "confirm", deletes: asStrings(value["deletes"]) };
  if (value["stale"] === true) return { kind: "stale", message };
  return { kind: "conflict", message };
}

interface Settled {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

export function doneOf(body: unknown): RestoreResult {
  if (!isRecord(body)) return { kind: "done", snapshot: "", paths: [] };
  const snapshot = isRecord(body["snapshot"]) ? body["snapshot"]["id"] : body["snapshot"];
  const paths = isRecord(body["snapshot"]) ? body["snapshot"]["paths"] : body["paths"];
  return { kind: "done", snapshot: asString(snapshot, ""), paths: asStrings(paths) };
}

async function settle(res: Promise<Settled>): Promise<RestoreResult> {
  const settled = await res;
  if (settled.status === 409) return conflictOf(await settled.json());
  const body: unknown = await unwrap(settled);
  return doneOf(body);
}

export const workdirApi = {
  changes: (id: string, range?: string) => unwrap(workdir().changes.$get({ param: { id }, query: { range } })),
  ranges: (id: string) => unwrap(workdir().ranges.$get({ param: { id } })),
  patch: (id: string, path?: string, range?: string) => unwrap(workdir().patch.$get({ param: { id }, query: { path, range } })),
  editor: (id: string, path: string) => unwrap(workdir().editor.$post({ param: { id }, json: { path } })),
  tree: (id: string, path: string) => unwrap(workdir().tree.$get({ param: { id }, query: { path } })),
  diff: (id: string, path: string, options: DiffOptions) =>
    unwrap(
      workdir().diff.$get({
        param: { id },
        query: {
          path,
          ...(options.from === null ? {} : { from: options.from }),
          context: String(options.context),
          ws: options.ignoreWhitespace ? "1" : "0",
          range: options.range,
        },
      }),
    ),
  file: (id: string, path: string, rev: ContentRev, range?: string) => unwrap(workdir().file.$get({ param: { id }, query: { path, rev, range } })),
  revert: (id: string, json: RevertBody) => settle(workdir().revert.$post({ param: { id }, json })),
  undo: (id: string, snapshot: string, notify: boolean) => settle(workdir().undo.$post({ param: { id }, json: { snapshot, notify } })),
};
