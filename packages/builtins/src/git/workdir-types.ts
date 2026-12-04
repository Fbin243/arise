export type ChangeKind = "added" | "modified" | "deleted" | "renamed" | "typechange" | "untracked" | "conflicted";
export type ChangeState = "saved" | "pending" | "both";
export type ContentRev = "work" | "head" | "base";
export type RevertTarget = "head" | "base";

export interface FileChange {
  path: string;
  from: string | null;
  kind: ChangeKind;
  state: ChangeState;
  added: number;
  deleted: number;
  binary: boolean;
}

export interface WorkdirChanges {
  base: string;
  mergeBase: string;
  head: string | null;
  files: FileChange[];
  truncated: boolean;
}

export interface TreeEntry {
  name: string;
  path: string;
  type: "dir" | "file" | "link";
  size: number;
  ignored: boolean;
}

export interface DiffLine {
  kind: "context" | "add" | "del" | "meta";
  text: string;
  old: number | null;
  new: number | null;
}

export interface DiffHunk {
  id: string;
  header: string;
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: DiffLine[];
}

export interface FilePatch {
  path: string;
  from: string | null;
  binary: boolean;
  truncated: boolean;
  hunks: DiffHunk[];
}

export interface FileContent {
  path: string;
  rev: ContentRev;
  exists: boolean;
  binary: boolean;
  size: number;
  truncated: boolean;
  text: string | null;
}

export interface SnapshotInfo {
  id: string;
  at: number;
  paths: string[];
}
