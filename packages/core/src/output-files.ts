import { randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  fsyncSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { DETAIL_MAX } from "./fsm/types.js";

const LIMIT = DETAIL_MAX;

export function outputSummary(text: string): string {
  if (text.length <= LIMIT) return text;
  const marker = `... (truncated, ${String(text.length)} chars)`;
  let end = LIMIT - marker.length;
  const code = text.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  return text.slice(0, end) + marker;
}

export interface OutputProjection {
  detail: string | null;
  file: string | null;
  chars: number | null;
}

export class OutputFiles {
  constructor(private readonly home: string | null) {}

  private directory(questId: string, create: boolean): string {
    if (this.home === null || !isAbsolute(this.home)) throw new Error("output storage requires an absolute daemon home");
    if (!/^[a-zA-Z0-9_-]+$/.test(questId)) throw new Error("invalid output owner");
    let directory = realpathSync(this.home);
    for (const part of ["quests", questId, "outputs"]) {
      directory = join(directory, part);
      if (create) mkdirSync(directory, { recursive: true, mode: 0o700 });
      const stat = lstatSync(directory);
      if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error("unsafe output directory");
    }
    return directory;
  }

  project(questId: string, text: string | null): OutputProjection {
    if (text === null || text.length <= LIMIT) return { detail: text, file: null, chars: null };
    const directory = this.directory(questId, true);
    const file = join(directory, `${randomUUID()}.txt`);
    const temporary = `${file}.tmp`;
    const fd = openSync(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    try {
      writeFileSync(fd, text, "utf8");
      fsyncSync(fd);
      linkSync(temporary, file);
    } finally {
      closeSync(fd);
      unlinkSync(temporary);
    }
    const dir = openSync(directory, constants.O_RDONLY);
    try {
      fsyncSync(dir);
    } finally {
      closeSync(dir);
    }
    return { detail: outputSummary(text), file, chars: text.length };
  }

  read(questId: string, file: string): string {
    const directory = this.directory(questId, false);
    const name = file.slice(directory.length + 1);
    if (!/^[a-f0-9-]{36}\.txt$/.test(name) || resolve(directory, name) !== file) throw new Error("output ownership mismatch");
    const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      if (!fstatSync(fd).isFile()) throw new Error("output is not a regular file");
      return readFileSync(fd, "utf8");
    } finally {
      closeSync(fd);
    }
  }
}
