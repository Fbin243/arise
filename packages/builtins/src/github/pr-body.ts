export const PR_BODY_LIMIT = 1500;

const NOTES_LIMIT = 20_000;
const LOGS_LIMIT = 30_000;

export interface VerifyResult {
  name: string;
  ok: boolean;
  output?: string | undefined;
  durationMs?: number | undefined;
}

export interface PrEvidence {
  results: VerifyResult[];
  notes: string;
  images: { name: string; url: string }[];
}

export interface PrBodyInput {
  title: string;
  plan: string;
  questId: string;
  evidence: PrEvidence;
}

export function excerpt(text: string, limit: number): string {
  const t = text.trim();
  if (t.length <= limit) return t;
  const cut = t.slice(0, limit);
  const para = cut.lastIndexOf("\n\n");
  const line = cut.lastIndexOf("\n");
  const half = limit / 2;
  let at = limit;
  if (para > half) at = para;
  else if (line > half) at = line;
  return `${cut.slice(0, at).trimEnd()}\n\n...`;
}

function duration(ms: number | undefined): string {
  if (ms === undefined) return "-";
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

function cell(text: string): string {
  return text.replaceAll("|", "\\|").replaceAll("\n", " ");
}

function html(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

function fenced(text: string): string {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = "`".repeat(longest + 1);
  return `${fence}text\n${text}\n${fence}`;
}

function resultTable(results: VerifyResult[]): string {
  const rows = results.map((r) => `| ${cell(r.name)} | ${r.ok ? "pass" : "fail"} | ${duration(r.durationMs)} |`);
  return ["| Check | Result | Duration |", "| --- | --- | --- |", ...rows].join("\n");
}

function logBlocks(results: VerifyResult[]): string[] {
  let budget = LOGS_LIMIT;
  const blocks: string[] = [];
  for (const r of results) {
    const output = (r.output ?? "").trim();
    if (output === "" || output.length > budget) continue;
    budget -= output.length;
    blocks.push(`<details><summary>${html(r.name)} output (last lines)</summary>\n\n${fenced(output)}\n\n</details>`);
  }
  return blocks;
}

function verification(results: VerifyResult[]): string {
  if (results.length === 0) return "### Verification\n\nNo verification commands were recorded.";
  return ["### Verification", resultTable(results), ...logBlocks(results)].join("\n\n");
}

function screenshots(images: PrEvidence["images"]): string[] {
  if (images.length === 0) return [];
  return ["### Screenshots", ...images.map((i) => `![${cell(i.name)}](${i.url})`)];
}

export function prBody(input: PrBodyInput): string {
  const { evidence } = input;
  return [
    input.title,
    "## Summary",
    excerpt(input.plan, PR_BODY_LIMIT),
    "## Test evidence",
    verification(evidence.results),
    "### Notes",
    excerpt(evidence.notes, NOTES_LIMIT),
    ...screenshots(evidence.images),
    `Quest ${input.questId}`,
  ].join("\n\n");
}
