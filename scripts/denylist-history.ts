import { type Finding, matchLine, scanContent, scanPath } from "./denylist-scan.ts";

export interface Commit {
  sha: string;
  authorName: string;
  authorEmail: string;
  committerName: string;
  committerEmail: string;
  message: string;
}

export interface BlobInfo {
  sha: string;
  size: number;
  path: string;
  commit: string;
}

export interface BlobText {
  blob: BlobInfo;
  text: string | null;
}

export interface History {
  commits: Commit[];
  paths: Map<string, string>;
  refs: string[];
  blobs: BlobInfo[];
  texts: () => Iterable<BlobText>;
}

export interface HistoryFinding {
  location: string;
  reason: string;
}

export interface Identity {
  identity: string;
  authored: number;
  committed: number;
}

export interface Group {
  key: string;
  count: number;
  examples: string[];
}

export interface HistoryReport {
  findings: HistoryFinding[];
  identities: Identity[];
  bigBlobs: BlobInfo[];
  absolutePaths: Group[];
  internalPaths: Group[];
  commits: number;
  blobs: number;
}

export const bigBlobBytes = 1024 * 1024;
const exampleLimit = 3;
const chunkBytes = 64 * 1024 * 1024;
const absolutePathPattern = /\/(?:Users|home)\/([A-Za-z0-9._-]+)\//g;
const genericUsers = new Set([
  "runner",
  "user",
  "username",
  "name",
  "you",
  "me",
  "example",
  "node",
  "app",
  "bun",
  "foo",
  "test",
  "alice",
  "bob",
  "$user",
]);
const internalPathRules: { key: string; test: (path: string) => boolean }[] = [
  { key: "docs/refactor/**", test: (p) => p.startsWith("docs/refactor/") },
  { key: "unit-test-review.md", test: (p) => p === "unit-test-review.md" || p.endsWith("/unit-test-review.md") },
  { key: "skills/**", test: (p) => p.startsWith("skills/") },
];

function short(sha: string): string {
  return sha.slice(0, 7);
}

function runGit(root: string, args: string[], stdin?: Uint8Array): Buffer {
  const res = Bun.spawnSync(["git", "-c", "core.quotepath=off", ...args], { cwd: root, stdin, stdout: "pipe", stderr: "pipe" });
  if (res.exitCode !== 0) throw new Error(`git ${args.join(" ")} failed: ${res.stderr.toString()}`);
  return res.stdout;
}

function lines(text: string): string[] {
  return text.split("\n").filter((l) => l !== "");
}

export function parseCommits(raw: string): Commit[] {
  return raw
    .split("\x02")
    .filter((record) => record.trim() !== "")
    .map((record) => {
      const [sha = "", authorName = "", authorEmail = "", committerName = "", committerEmail = "", message = ""] = record
        .replace(/^\n/, "")
        .split("\0");
      return { sha, authorName, authorEmail, committerName, committerEmail, message };
    });
}

export function parseRaw(raw: string): { paths: Map<string, string>; blobs: Map<string, { path: string; commit: string }> } {
  const paths = new Map<string, string>();
  const blobs = new Map<string, { path: string; commit: string }>();
  let commit = "";
  for (const line of lines(raw)) {
    if (line.startsWith("\x01")) {
      commit = line.slice(1);
      continue;
    }
    const tab = line.indexOf("\t");
    if (!line.startsWith(":") || tab < 0) continue;
    const fields = line.slice(1, tab).split(" ");
    const sha = fields[3] ?? "";
    const path = line.slice(tab + 1);
    paths.set(path, commit);
    if (/^0+$/.test(sha) || sha === "") continue;
    blobs.set(sha, { path, commit });
  }
  return { paths, blobs };
}

export function parseBlobCheck(raw: string, introduced: Map<string, { path: string; commit: string }>): BlobInfo[] {
  const out: BlobInfo[] = [];
  for (const line of lines(raw)) {
    const [type = "", sha = "", size = "0", ...rest] = line.split(" ");
    if (type !== "blob") continue;
    const origin = introduced.get(sha);
    out.push({ sha, size: Number(size), path: origin?.path ?? rest.join(" "), commit: origin?.commit ?? "" });
  }
  return out;
}

export function parseBatch(buffer: Buffer): { sha: string; content: Buffer }[] {
  const out: { sha: string; content: Buffer }[] = [];
  let pos = 0;
  while (pos < buffer.length) {
    const end = buffer.indexOf(10, pos);
    if (end < 0) break;
    const [sha = "", type = "", size = "0"] = buffer.toString("utf8", pos, end).split(" ");
    if (type === "missing") {
      pos = end + 1;
      continue;
    }
    const start = end + 1;
    const length = Number(size);
    out.push({ sha, content: buffer.subarray(start, start + length) });
    pos = start + length + 1;
  }
  return out;
}

export function chunkBlobs(blobs: BlobInfo[], limit: number): BlobInfo[][] {
  const chunks: BlobInfo[][] = [];
  let current: BlobInfo[] = [];
  let bytes = 0;
  for (const blob of blobs) {
    if (current.length > 0 && bytes + blob.size > limit) {
      chunks.push(current);
      current = [];
      bytes = 0;
    }
    current.push(blob);
    bytes += blob.size;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

function isBinary(content: Buffer): boolean {
  return content.subarray(0, 8000).includes(0);
}

function* readTexts(root: string, blobs: BlobInfo[]): Generator<BlobText> {
  for (const chunk of chunkBlobs(blobs, chunkBytes)) {
    const input = new TextEncoder().encode(`${chunk.map((b) => b.sha).join("\n")}\n`);
    const bySha = new Map(chunk.map((b) => [b.sha, b]));
    for (const entry of parseBatch(runGit(root, ["cat-file", "--batch"], input))) {
      const blob = bySha.get(entry.sha);
      if (blob) yield { blob, text: isBinary(entry.content) ? null : entry.content.toString("utf8") };
    }
  }
}

export function readHistory(root: string): History {
  const commits = parseCommits(runGit(root, ["log", "--all", "--format=%H%x00%an%x00%ae%x00%cn%x00%ce%x00%B%x02"]).toString());
  const raw = parseRaw(runGit(root, ["log", "--all", "-m", "--raw", "--no-abbrev", "--no-renames", "--format=%x01%H"]).toString());
  const objects = runGit(root, ["rev-list", "--all", "--objects"]);
  const checked = runGit(root, ["cat-file", "--batch-check=%(objecttype) %(objectname) %(objectsize) %(rest)"], objects).toString();
  const blobs = parseBlobCheck(checked, raw.blobs);
  const refs = lines(runGit(root, ["for-each-ref", "--format=%(refname)"]).toString());
  return { commits, paths: raw.paths, refs, blobs, texts: () => readTexts(root, blobs) };
}

function groupOf(groups: Map<string, Group>, key: string): Group {
  const existing = groups.get(key);
  if (existing) return existing;
  const created: Group = { key, count: 0, examples: [] };
  groups.set(key, created);
  return created;
}

function addExample(group: Group, example: string, weight: number): void {
  group.count += weight;
  if (group.examples.length < exampleLimit && !group.examples.includes(example)) group.examples.push(example);
}

function absoluteUsers(text: string): Map<string, number> {
  const users = new Map<string, number>();
  for (const match of text.matchAll(absolutePathPattern)) {
    const user = match[1] ?? "";
    if (genericUsers.has(user.toLowerCase())) continue;
    users.set(user, (users.get(user) ?? 0) + 1);
  }
  return users;
}

function toFindings(prefix: string, found: Finding[]): HistoryFinding[] {
  return found.map((f) => ({ location: `${prefix}${f.line > 0 ? `:${f.line}` : ""}`, reason: f.reason }));
}

function metadataFindings(commit: Commit, patterns: string[]): HistoryFinding[] {
  const id = short(commit.sha);
  const fields = [
    { label: "author name", value: commit.authorName },
    { label: "author email", value: commit.authorEmail },
    { label: "committer name", value: commit.committerName },
    { label: "committer email", value: commit.committerEmail },
  ];
  const out: HistoryFinding[] = [];
  for (const field of fields) {
    for (const index of matchLine(field.value, patterns))
      out.push({ location: `commit ${id} ${field.label}`, reason: `denylist pattern #${index + 1}` });
  }
  return out.concat(toFindings(`commit ${id} message`, scanContent({ path: "", content: commit.message }, patterns)));
}

function identities(commits: Commit[]): Identity[] {
  const map = new Map<string, Identity>();
  const entry = (identity: string): Identity => {
    const existing = map.get(identity);
    if (existing) return existing;
    const created = { identity, authored: 0, committed: 0 };
    map.set(identity, created);
    return created;
  };
  for (const c of commits) {
    entry(`${c.authorName} <${c.authorEmail}>`).authored += 1;
    entry(`${c.committerName} <${c.committerEmail}>`).committed += 1;
  }
  return [...map.values()].sort((a, b) => b.authored + b.committed - (a.authored + a.committed) || a.identity.localeCompare(b.identity));
}

function sorted(groups: Map<string, Group>): Group[] {
  return [...groups.values()].sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
}

export function analyzeHistory(history: History, patterns: string[]): HistoryReport {
  const findings: HistoryFinding[] = [];
  const users = new Map<string, Group>();
  const internal = new Map<string, Group>();
  const trackUsers = (text: string, where: string): void => {
    for (const [user, count] of absoluteUsers(text)) addExample(groupOf(users, user), where, count);
  };
  for (const ref of history.refs) {
    for (const index of matchLine(ref, patterns)) findings.push({ location: `ref ${ref}`, reason: `denylist pattern #${index + 1}` });
  }
  for (const [path, commit] of history.paths) {
    const where = `${short(commit)}:${path}`;
    findings.push(...toFindings(where, scanPath(path, patterns)));
    trackUsers(path, where);
    for (const rule of internalPathRules) {
      if (rule.test(path)) addExample(groupOf(internal, rule.key), where, 1);
    }
  }
  for (const commit of history.commits) {
    findings.push(...metadataFindings(commit, patterns));
    trackUsers(commit.message, `commit ${short(commit.sha)} message`);
  }
  for (const { blob, text } of history.texts()) {
    if (text === null) continue;
    const where = `${short(blob.commit)}:${blob.path}`;
    if (patterns.length > 0) findings.push(...toFindings(where, scanContent({ path: blob.path, content: text }, patterns)));
    trackUsers(text, where);
  }
  return {
    findings,
    identities: identities(history.commits),
    bigBlobs: history.blobs.filter((b) => b.size > bigBlobBytes).sort((a, b) => b.size - a.size),
    absolutePaths: sorted(users),
    internalPaths: sorted(internal),
    commits: history.commits.length,
    blobs: history.blobs.length,
  };
}

export function hasInformational(report: HistoryReport): boolean {
  return report.bigBlobs.length > 0 || report.absolutePaths.length > 0 || report.internalPaths.length > 0;
}

export function historyExitCode(report: HistoryReport, strict: boolean): number {
  if (report.findings.length > 0) return 1;
  return strict && hasInformational(report) ? 1 : 0;
}

function megabytes(size: number): string {
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function groupLines(groups: Group[]): string[] {
  return groups.map((g) => `  ${g.key}: ${g.count} (e.g. ${g.examples.join(", ")})`);
}

export function formatReport(report: HistoryReport): string[] {
  const out = [`history: ${report.commits} commit(s), ${report.blobs} blob(s) scanned`];
  out.push(`denylist findings: ${report.findings.length}`);
  for (const f of report.findings) out.push(`  ${f.location} ${f.reason}`);
  out.push(`identities (${report.identities.length}):`);
  for (const i of report.identities) out.push(`  ${i.identity}: authored ${i.authored}, committed ${i.committed}`);
  out.push(`blobs over ${megabytes(bigBlobBytes)} (${report.bigBlobs.length}):`);
  for (const b of report.bigBlobs) out.push(`  ${megabytes(b.size)} ${short(b.sha)} ${short(b.commit)}:${b.path}`);
  out.push(`absolute local paths (${report.absolutePaths.length} user(s)):`);
  out.push(...groupLines(report.absolutePaths));
  out.push(`internal paths (${report.internalPaths.length} group(s)):`);
  out.push(...groupLines(report.internalPaths));
  return out;
}
