import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative, resolve } from "node:path";
import { envSnapshot } from "./env.js";

export interface Rewrite {
  file: string;
  line: number;
  before: string;
  after: string;
}

export interface Notice {
  file: string;
  line: number;
  message: string;
}

export interface ImportOptions {
  source: string;
  dest: string;
  dryRun: boolean;
  force: boolean;
}

export interface ImportReport {
  imported: { id: string; files: number }[];
  skipped: { id: string; reason: string }[];
  rewrites: Rewrite[];
  notices: Notice[];
}

interface Rule {
  pattern: RegExp;
  replace: string;
}

const rules: Rule[] = [
  { pattern: /(?<![\w.~${}/-])(?:[\w.~${}-]*\/)*\.opencode\/skills\//g, replace: "~/.arise/skills/" },
  { pattern: /(?<![\w.~${}/-])(?:[\w.~${}-]*\/)*shadows\/[\w.-]+\/skills\//g, replace: "~/.arise/skills/" },
  { pattern: /(?<![\w.~${}/-])(?:[\w.~${}-]*\/)*shadows\/[\w.-]+\//g, replace: "~/.arise/" },
  { pattern: /\barise inventory\b/g, replace: "arise skills" },
  { pattern: /\s--shadow(?:=|\s+)[\w.-]+/g, replace: "" },
];

const droppedCommand = /\barise (chronicle|watch|raid|gate|sensor|dungeon|shadow|level)\b/g;
const skippedEntries = new Set([".DS_Store", "__pycache__", "node_modules"]);

export function defaultSkillsDest(env: Record<string, string | undefined> = envSnapshot()): string {
  return join(env["ARISE_HOME"] ?? join(homedir(), ".arise"), "skills");
}

export function expandHome(path: string): string {
  if (path === "~") return homedir();
  if (path.startsWith("~/")) return join(homedir(), path.slice(2));
  return resolve(path);
}

export function rewriteLine(line: string): string {
  return rules.reduce((acc, rule) => acc.replace(rule.pattern, rule.replace), line);
}

export function rewriteText(file: string, text: string): { text: string; rewrites: Rewrite[]; notices: Notice[] } {
  const rewrites: Rewrite[] = [];
  const notices: Notice[] = [];
  const out = text.split("\n").map((before, i) => {
    const after = rewriteLine(before);
    if (after !== before) rewrites.push({ file, line: i + 1, before: before.trim(), after: after.trim() });
    const dropped = new Set([...after.matchAll(droppedCommand)].map((m) => m[1] ?? ""));
    for (const name of dropped) notices.push({ file, line: i + 1, message: `uses dropped command "arise ${name}", review by hand` });
    return after;
  });
  return { text: out.join("\n"), rewrites, notices };
}

function listFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    if (skippedEntries.has(name)) continue;
    const path = join(dir, name);
    const info = lstatSync(path);
    if (info.isSymbolicLink()) continue;
    if (info.isDirectory()) out.push(...listFiles(path));
    else if (info.isFile()) out.push(path);
  }
  return out;
}

export function findSkills(source: string): string[] {
  return readdirSync(source)
    .sort()
    .filter((name) => {
      const path = join(source, name);
      return lstatSync(path).isDirectory() && existsSync(join(path, "SKILL.md"));
    });
}

function copySkill(id: string, opts: ImportOptions, report: ImportReport): void {
  const from = join(opts.source, id);
  const to = join(opts.dest, id);
  if (existsSync(to) && !opts.force) {
    report.skipped.push({ id, reason: `${to} exists (use --force to replace)` });
    return;
  }
  const files = listFiles(from);
  if (!opts.dryRun && existsSync(to)) rmSync(to, { recursive: true, force: true });
  for (const file of files) {
    const rel = join(id, relative(from, file));
    const raw = readFileSync(file);
    let data: Buffer | string = raw;
    if (!raw.includes(0)) {
      const res = rewriteText(rel, raw.toString("utf8"));
      report.rewrites.push(...res.rewrites);
      report.notices.push(...res.notices);
      data = res.text;
    }
    if (opts.dryRun) continue;
    const target = join(opts.dest, rel);
    mkdirSync(join(target, ".."), { recursive: true, mode: 0o700 });
    writeFileSync(target, data, { mode: statSync(file).mode & 0o777 });
  }
  report.imported.push({ id, files: files.length });
}

export function importSkills(opts: ImportOptions): ImportReport {
  if (!existsSync(opts.source) || !statSync(opts.source).isDirectory()) throw new Error(`not a directory: ${opts.source}`);
  const report: ImportReport = { imported: [], skipped: [], rewrites: [], notices: [] };
  if (!opts.dryRun) mkdirSync(opts.dest, { recursive: true, mode: 0o700 });
  for (const id of findSkills(opts.source)) copySkill(id, opts, report);
  return report;
}

export function formatImportReport(report: ImportReport, opts: ImportOptions): string[] {
  const verb = opts.dryRun ? "would import" : "imported";
  const out: string[] = [];
  for (const r of report.rewrites) out.push(`rewrite ${r.file}:${r.line}`, `  - ${r.before}`, `  + ${r.after}`);
  for (const n of report.notices) out.push(`review  ${n.file}:${n.line} ${n.message}`);
  for (const s of report.skipped) out.push(`skip    ${s.id}: ${s.reason}`);
  for (const s of report.imported) out.push(`${verb} ${s.id} (${s.files} files) -> ${join(opts.dest, s.id)}`);
  out.push(`${report.imported.length} skill(s) ${verb}, ${report.rewrites.length} rewrite(s), ${report.notices.length} to review`);
  return out;
}
