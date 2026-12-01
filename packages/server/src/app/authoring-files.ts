import {
  constants,
  closeSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  opendirSync,
  readSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, parse, resolve } from "node:path";
import type { QuestService } from "./quest-service.js";
import { assertWritable, HttpError, targetOf, type Target } from "./registry-store.js";

export const DEFINITION_BYTES = 65_536;
export const SCRIPT_BYTES = 262_144;

export interface AuthoringRef {
  target: Target;
  folder: "actions" | "events" | "watchers" | "scripts";
  id: string;
}

export function authoringTarget(engine: QuestService, scope: "user" | "project", repo?: string): Target {
  if (scope === "user" && repo !== undefined) throw new HttpError(400, "scope=user does not accept repo");
  const target = targetOf(engine, scope, repo);
  assertWritable(target.dir);
  safeAncestors(target.dir);
  return target;
}

export function authoringId(id: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(id) || id.includes("..")) throw new HttpError(400, "invalid exact file id");
  if (/(^|[._-])(state|packs?|token|secrets?|config|database|db|env)([._-]|$)/i.test(id)) throw new HttpError(403, "protected file id");
  return id;
}

function maybeStat(path: string) {
  try {
    return lstatSync(path);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return;
    throw error;
  }
}

function safeAncestors(path: string): void {
  const absolute = resolve(path);
  let current = parse(absolute).root;
  for (const part of absolute.slice(current.length).split("/").filter(Boolean)) {
    current = join(current, part);
    const info = maybeStat(current);
    if (info === undefined) continue;
    if (info.isSymbolicLink()) throw new HttpError(403, "symlinks are forbidden in authoring paths");
    if (current !== absolute && !info.isDirectory()) throw new HttpError(403, "invalid authoring parent");
  }
}

export function authoringPath(ref: AuthoringRef): string {
  const id = authoringId(ref.id);
  const root = join(ref.target.dir, ref.folder);
  assertWritable(root);
  safeAncestors(root);
  let file = id;
  if (ref.folder !== "scripts") {
    const yaml = maybeStat(join(ref.target.dir, ref.folder, `${id}.yaml`));
    const yml = maybeStat(join(ref.target.dir, ref.folder, `${id}.yml`));
    if (yaml !== undefined && yml !== undefined) throw new HttpError(409, "ambiguous definition extensions");
    file = yml === undefined ? `${id}.yaml` : `${id}.yml`;
  }
  const path = join(root, file);
  assertWritable(path);
  safeAncestors(path);
  const info = maybeStat(path);
  if (info !== undefined && (!info.isFile() || info.nlink !== 1)) throw new HttpError(403, "authoring requires a regular unlinked file");
  return path;
}

function boundedContent(fd: number, limit: number): { content: string; bytes: number } {
  const buffer = Buffer.alloc(limit + 1);
  let bytes = 0;
  while (bytes < buffer.length) {
    const count = readSync(fd, buffer, bytes, buffer.length - bytes, null);
    if (count === 0) break;
    bytes += count;
  }
  if (bytes > limit) throw new HttpError(413, "authoring content exceeds byte limit");
  try {
    return { content: new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, bytes)), bytes };
  } catch {
    throw new HttpError(422, "authoring file must contain UTF-8 text");
  }
}

export function readAuthoring(ref: AuthoringRef): { content: string; bytes: number; executable: boolean } {
  const path = authoringPath(ref);
  if (maybeStat(path) === undefined) throw new HttpError(404, "authoring file not found");
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = fstatSync(fd);
    const limit = ref.folder === "scripts" ? SCRIPT_BYTES : DEFINITION_BYTES;
    if (!info.isFile() || info.nlink !== 1) throw new HttpError(403, "invalid authoring file");
    if (info.size > limit) throw new HttpError(413, "authoring content exceeds byte limit");
    return { ...boundedContent(fd, limit), executable: (info.mode & 0o111) !== 0 };
  } finally {
    closeSync(fd);
  }
}

export function atomicAuthoring(ref: AuthoringRef, content: string, executable: boolean): number {
  const path = authoringPath(ref);
  const bytes = Buffer.byteLength(content, "utf8");
  const limit = ref.folder === "scripts" ? SCRIPT_BYTES : DEFINITION_BYTES;
  if (bytes > limit) throw new HttpError(413, "authoring content exceeds byte limit");
  if (Buffer.from(content, "utf8").toString("utf8") !== content) throw new HttpError(422, "content must be valid UTF-8 text");
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  safeAncestors(path);
  const temporary = join(dirname(path), `.authoring-${crypto.randomUUID()}`);
  const fd = openSync(
    temporary,
    constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
    executable ? 0o700 : 0o600,
  );
  try {
    writeFileSync(fd, content, "utf8");
  } catch (error) {
    unlinkSync(temporary);
    throw error;
  } finally {
    closeSync(fd);
  }
  try {
    authoringPath(ref);
    renameSync(temporary, path);
  } catch (error) {
    unlinkSync(temporary);
    throw error;
  }
  return bytes;
}

export function removeAuthoring(ref: AuthoringRef): void {
  const path = authoringPath(ref);
  if (maybeStat(path) === undefined) throw new HttpError(404, "authoring file not found");
  unlinkSync(path);
}

function listedId(folder: AuthoringRef["folder"], file: string): string | undefined {
  if (folder !== "scripts" && !/\.ya?ml$/.test(file)) return;
  const id = folder === "scripts" ? file : file.replace(/\.ya?ml$/, "");
  try {
    return authoringId(id);
  } catch (error) {
    if (error instanceof HttpError) return;
    throw error;
  }
}

export function listAuthoring(ref: Omit<AuthoringRef, "id">, limit: number) {
  const root = join(ref.target.dir, ref.folder);
  assertWritable(root);
  safeAncestors(root);
  const items: { id: string; bytes: number; executable: boolean }[] = [];
  if (maybeStat(root) === undefined) return { items, truncated: false };
  const dir = opendirSync(root);
  let scanned = 0;
  try {
    for (let entry = dir.readSync(); entry !== null; entry = dir.readSync()) {
      scanned += 1;
      if (scanned > 1000) return { items, truncated: true };
      const id = listedId(ref.folder, entry.name);
      if (id === undefined) continue;
      if (items.length === limit) return { items, truncated: true };
      const path = authoringPath({ ...ref, id });
      const info = lstatSync(path);
      items.push({ id, bytes: info.size, executable: (info.mode & 0o111) !== 0 });
    }
    return { items, truncated: false };
  } finally {
    dir.closeSync();
  }
}
