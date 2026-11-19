import { basename, extname } from "node:path";

const PREFIX = "arise";
const MAX_ID = 48;

export type ProcKind = "daemon" | "script" | "tool" | "mcp" | "tunnel";

export function procName(kind: ProcKind, id?: string): string {
  const clean = (id ?? "")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_ID);
  return clean === "" ? `${PREFIX}-${kind}` : `${PREFIX}-${kind}:${clean}`;
}

export function procId(path: string): string {
  return basename(path, extname(path));
}
