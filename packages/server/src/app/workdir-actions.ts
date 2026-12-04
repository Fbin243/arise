import { exportPatch, listChanges, PatchLimitError, revisionChanges } from "@arise/builtins";
import { stat } from "node:fs/promises";
import type { QuestService } from "./quest-service.js";
import { HttpError } from "./registry-store.js";
import { readSource, safeFile, safePath, workdirOf, WORKDIR_LIMITS } from "./workdir-view.js";

export async function workdirPatch(
  engine: QuestService,
  id: string,
  query: { path?: string | undefined; range?: string | undefined },
): Promise<{ text: string }> {
  const w = await readSource(engine, id, query.range);
  if (!w?.cmp) throw new HttpError(404, "patch unavailable");
  let paths: string[] | undefined;
  if (query.path) {
    const path = await safeFile(w.dir, query.path);
    const changes = w.readOnly
      ? await revisionChanges(w.dir, w.cmp, WORKDIR_LIMITS.files)
      : await listChanges(w.dir, w.cmp, WORKDIR_LIMITS.files);
    const from = changes.files.find((file) => file.path === path)?.from;
    paths = from ? [path, await safeFile(w.dir, from)] : [path];
  }
  const text = await exportPatch(w.dir, {
    mergeBase: w.cmp.mergeBase,
    ...(w.readOnly && w.cmp.head ? { head: w.cmp.head } : {}),
    context: 3,
    ignoreWhitespace: false,
    maxLines: WORKDIR_LIMITS.diffLines,
    ...(paths ? { paths } : {}),
  }).catch((error: unknown) => {
    if (error instanceof PatchLimitError) throw new HttpError(413, error.message);
    throw error;
  });
  if (Buffer.byteLength(text) > WORKDIR_LIMITS.bytes) throw new HttpError(413, "patch exceeds download limit");
  return { text };
}

export async function workdirEditor(engine: QuestService, id: string, path: string): Promise<{ uri: string }> {
  const w = await workdirOf(engine, id);
  if (!w) throw new HttpError(404, "workdir unavailable");
  const { abs } = await safePath(w.dir, await safeFile(w.dir, path));
  const info = await stat(abs).catch((error: unknown) => {
    throw new HttpError(404, String(error));
  });
  if (!info.isFile()) throw new HttpError(400, "not a regular file");
  return { uri: `vscode://file${abs.split("/").map(encodeURIComponent).join("/")}` };
}
