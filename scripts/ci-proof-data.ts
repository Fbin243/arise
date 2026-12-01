export const CI_WORKFLOW = ".github/workflows/ci.yml";
export const PROOF_VERSION = 1;

export interface Identity {
  version: number;
  repository: string;
  repositoryId: number;
  runId: number;
  attempt: number;
  pr: number;
  head: string;
  base: string;
  commit: string;
  tree: string;
  parents: string[];
  workflowHash: string;
  lockHash: string;
  cargoLockHash: string;
  packageManager: string;
  bun: string;
  runtime: string;
  mac: string[];
  linux: boolean;
}

export interface Job {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
}

export function object(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("expected object");
  return value as Record<string, unknown>;
}

export function text(value: unknown, limit = 512): string {
  if (typeof value !== "string" || value.length === 0 || value.length > limit) throw new Error("expected bounded nonempty string");
  return value;
}

export function number(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) throw new Error("expected positive integer");
  return value;
}

export function array(value: unknown): unknown[] {
  if (!Array.isArray(value) || value.length > 1000) throw new Error("expected bounded array");
  return value;
}

export function sha(value: unknown, length = 40): string {
  const result = text(value);
  if (!new RegExp(`^[a-f0-9]{${length}}$`).test(result)) throw new Error("invalid digest");
  return result;
}

export function repository(value: unknown): string {
  const result = text(value);
  if (!/^[\w.-]+\/[\w.-]+$/.test(result) || result.split("/").some((part) => part === "." || part === "..")) {
    throw new Error("invalid repository");
  }
  return result;
}

export function labels(value: unknown): string[] {
  const result = array(value).map((item) => text(item));
  if (result.length === 0 || result.length > 10 || !result.every((label) => /^[\w.-]+$/.test(label))) {
    throw new Error("invalid runner labels");
  }
  return result;
}

export function identity(value: unknown): Identity {
  const data = object(value);
  if (data["version"] !== PROOF_VERSION || typeof data["linux"] !== "boolean") throw new Error("unsupported proof contract");
  const result: Identity = {
    version: PROOF_VERSION,
    repository: repository(data["repository"]),
    repositoryId: number(data["repositoryId"]),
    runId: number(data["runId"]),
    attempt: number(data["attempt"]),
    pr: number(data["pr"]),
    head: sha(data["head"]),
    base: sha(data["base"]),
    commit: sha(data["commit"]),
    tree: sha(data["tree"]),
    parents: array(data["parents"]).map((item) => sha(item)),
    workflowHash: sha(data["workflowHash"], 64),
    lockHash: sha(data["lockHash"], 64),
    cargoLockHash: sha(data["cargoLockHash"], 64),
    packageManager: text(data["packageManager"]),
    bun: text(data["bun"]),
    runtime: text(data["runtime"]),
    mac: labels(data["mac"]),
    linux: data["linux"],
  };
  if (result.parents.length !== 2 || result.parents[0] !== result.base || result.parents[1] !== result.head) {
    throw new Error("tested merge parents do not match captured base/head");
  }
  if (result.packageManager !== `bun@${result.bun}`) throw new Error("Bun does not match the project pin");
  return result;
}

export function job(value: unknown): Job {
  const data = object(value);
  const conclusion = data["conclusion"];
  if (conclusion !== null && typeof conclusion !== "string") throw new Error("invalid job conclusion");
  return { id: number(data["id"]), name: text(data["name"]), status: text(data["status"]), conclusion };
}

export function proofName(kind: "identity" | "receipt", runId: number, attempt: number): string {
  return `ci-${kind}-${number(runId)}-${number(attempt)}`;
}

export function matchesRunHead(source: Identity, value: unknown): boolean {
  return value === source.head || value === source.commit;
}

export function expectedJobs(source: Identity): Map<string, "success" | "skipped"> {
  const mac = source.mac[0];
  if (mac === undefined || mac === "ubuntu-22.04") throw new Error("ambiguous platform job names");
  const result = new Map<string, "success" | "skipped">([
    ["capture", "success"],
    ["check", "success"],
    [`binary-${mac}`, "success"],
    [`desktop-${mac}`, "success"],
    ["linux-check", source.linux ? "success" : "skipped"],
    ["receipt", "success"],
  ]);
  if (source.linux) {
    result.set("binary-ubuntu-22.04", "success");
    result.set("desktop-ubuntu-22.04", "success");
  }
  return result;
}

export function validateJobs(source: Identity, jobs: Job[], creating = false): number[] {
  const expected = expectedJobs(source);
  if (jobs.length !== expected.size || new Set(jobs.map((item) => item.id)).size !== jobs.length) {
    throw new Error("missing, duplicate or unexpected CI jobs");
  }
  for (const item of jobs) {
    const conclusion = expected.get(item.name);
    if (conclusion === undefined) throw new Error("unexpected CI job");
    expected.delete(item.name);
    const pendingReceipt = creating && item.name === "receipt" && item.status === "in_progress" && item.conclusion === null;
    if (!pendingReceipt && (item.status !== "completed" || item.conclusion !== conclusion))
      throw new Error(`CI job not accepted: ${item.name}`);
  }
  if (expected.size !== 0) throw new Error("duplicate job names");
  return jobs.map((item) => item.id).sort((left, right) => left - right);
}
