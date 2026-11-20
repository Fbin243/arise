export interface Source {
  file: string;
  src: string;
}

export interface Metric {
  name: string;
  total: number;
  detail: string;
}

const gitTerms = ["commitAll", "rebase", "worktree", "branch", "push", "diff"];
const arrayReceivers = new Set(["workspace", "ws"]);
const identifier = /[A-Za-z_$][\w$]*/g;
const catchSwallow = /\.catch\(\s*\(\)\s*=>\s*undefined\s*\)/g;
const castNever = /\bas never\b/g;
const castUnknown = /\bas unknown as\b/g;
const dbPrepare = /\b(?:db|raw|sqlite)\.prepare\(/g;
const storeFiles = [/^packages\/core\/src\/store\//];

const isTest = (file: string): boolean => /(\.test\.tsx?|test-support\.ts)$/.test(file);
const srcOf = (sources: Source[]): Source[] => sources.filter((s) => /^packages\/[^/]+\/src\//.test(s.file) && !isTest(s.file));
const inPackage = (sources: Source[], pkg: string): Source[] => sources.filter((s) => s.file.startsWith(`packages/${pkg}/src/`));

function words(id: string): string[] {
  return id
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[\s_$]+/)
    .map((w) => w.toLowerCase());
}

function termOf(id: string): string | undefined {
  if (id.includes("commitAll")) return "commitAll";
  const parts = words(id);
  return gitTerms.find((t) => t !== "commitAll" && parts.some((w) => w === t || w === `${t}s` || w === `${t}es`));
}

function countMatches(src: string, pattern: RegExp): number {
  return [...src.matchAll(pattern)].length;
}

function isArrayPush(src: string, index: number, id: string): boolean {
  if (id !== "push" || src[index - 1] !== ".") return false;
  const receiver = /([A-Za-z_$][\w$]*)$/.exec(src.slice(0, index - 1))?.[1] ?? "";
  return !arrayReceivers.has(receiver);
}

export function gitSymbols(sources: Source[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const { src } of sources) {
    for (const match of src.matchAll(identifier)) {
      const id = match[0];
      if (isArrayPush(src, match.index, id)) continue;
      const term = termOf(id);
      if (term !== undefined) counts.set(term, (counts.get(term) ?? 0) + 1);
    }
  }
  return counts;
}

function describeCounts(counts: Map<string, number>): string {
  return gitTerms.map((t) => `${t} ${String(counts.get(t) ?? 0)}`).join(", ");
}

function sum(counts: Map<string, number>): number {
  return [...counts.values()].reduce((a, b) => a + b, 0);
}

function perPackage(sources: Source[], pattern: RegExp): { total: number; detail: string } {
  const by = new Map<string, number>();
  for (const s of sources) {
    const pkg = /^packages\/([^/]+)\//.exec(s.file)?.[1] ?? "other";
    const n = countMatches(s.src, pattern);
    if (n > 0) by.set(pkg, (by.get(pkg) ?? 0) + n);
  }
  const entries = [...by.entries()].sort((a, b) => b[1] - a[1]);
  return { total: entries.reduce((a, [, n]) => a + n, 0), detail: entries.map(([k, n]) => `${k} ${String(n)}`).join(", ") };
}

export function metrics(sources: Source[]): Metric[] {
  const code = srcOf(sources);
  const core = gitSymbols(inPackage(code, "core"));
  const sdk = gitSymbols(inPackage(code, "sdk"));
  const outsideStore = code.filter((s) => !storeFiles.some((re) => re.test(s.file)));
  const prepareInTests = sources.filter(
    (s) => isTest(s.file) && s.file.startsWith("packages/") && !storeFiles.some((re) => re.test(s.file)),
  );
  const never = perPackage(code, castNever);
  const unknown = perPackage(code, castUnknown);
  const swallow = perPackage(code, catchSwallow);
  const prepare = perPackage(outsideStore, dbPrepare);
  return [
    { name: "git symbols in core", total: sum(core), detail: describeCounts(core) },
    { name: "git symbols in sdk", total: sum(sdk), detail: describeCounts(sdk) },
    { name: "`as never` casts", total: never.total, detail: never.detail },
    { name: "`as unknown as` casts", total: unknown.total, detail: unknown.detail },
    { name: "`.catch(() => undefined)`", total: swallow.total, detail: swallow.detail },
    {
      name: "db.prepare outside store",
      total: prepare.total,
      detail: `${prepare.detail}; in tests ${String(perPackage(prepareInTests, dbPrepare).total)}`,
    },
  ];
}

export function report(sources: Source[]): string[] {
  return [
    "fitness (git symbols and casts are report only; SQL outside the store, `as never` in the store and control keys in quest_facts fail in rules):",
    ...metrics(sources).map((m) => `  ${m.name}: ${String(m.total)} (${m.detail})`),
  ];
}
