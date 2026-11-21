import type { ZodError } from "zod/v4";
import { type ConfigProblem, type PathKey, type YamlSource, misplacedTemplates, problemAt } from "./yaml-source.js";

type Issue = ZodError["issues"][number];

export const REMOVED_KEYS: Record<string, string> = {
  verdict: "removed in configVersion 2: declare typed outputs on the agent step and route with on.revise.when",
  onlyOnLoop: "removed in configVersion 2: use when: with an expression such as input.given == true",
  transform: "removed in configVersion 2: use a parser: script that returns events",
  payloadMap: "removed in configVersion 2: use payload: with {{ event.field }} lookups",
  react: "removed in configVersion 2: use on.fail with goto, or a trigger",
  until: "removed from wait in configVersion 2: use a scoped trigger calling wait.resolve with outcome: success",
  failOn: "removed from wait in configVersion 2: use a scoped trigger calling wait.resolve with outcome: fail",
  poll: "removed in configVersion 2: use watch: { uses, with, every }",
  signature: "removed in configVersion 2: use verify: { hmac-sha256: { secret, header } }",
  rateLimitPerMin: "renamed in configVersion 2: use rateLimit: 60/min",
  timeoutMin: "renamed in configVersion 2: use timeout: 20m",
  idleMin: "renamed in configVersion 2: use idle: 5m",
  maxWaitMin: "renamed in configVersion 2: use maxWait: 1h",
  remindMin: "renamed in configVersion 2: use remind: 1h",
  timeoutSec: "renamed in configVersion 2: use timeout: 30s",
  kind: "removed in configVersion 2: use uses: and with:",
  bot: "removed in configVersion 2: use agent:",
  actions: "removed in configVersion 2: use then:",
  action: "removed in configVersion 2: use then: { uses, with }",
  filter: "renamed in configVersion 2: webhooks use match: for equality on fields",
};

function keysOf(issue: Issue): string[] {
  return issue.code === "unrecognized_keys" ? issue.keys : [];
}

function messageOf(issue: Issue): string {
  if (issue.code === "invalid_type") return issue.message.replace(/^Invalid input: /, "");
  return issue.message;
}

interface Flat {
  issue: Issue;
  path: PathKey[];
}

function flatten(issue: Issue, prefix: PathKey[]): Flat[] {
  const path = [...prefix, ...issue.path.map((part): PathKey => (typeof part === "symbol" ? String(part) : part))];
  if (issue.code !== "invalid_union") return [{ issue, path }];
  const best = issue.errors.reduce((a, b) => (b.length < a.length ? b : a), issue.errors[0] ?? []);
  return best.length === 0 ? [{ issue, path }] : best.flatMap((inner) => flatten(inner, path));
}

export function issueProblems(source: YamlSource, issues: readonly Issue[]): ConfigProblem[] {
  const out: ConfigProblem[] = [];
  for (const { issue, path } of issues.flatMap((item) => flatten(item, []))) {
    const unknown = keysOf(issue);
    if (unknown.length === 0) {
      out.push(problemAt(source, path, messageOf(issue)));
      continue;
    }
    for (const key of unknown) {
      const hint = REMOVED_KEYS[key];
      out.push(problemAt(source, [...path, key], hint === undefined ? `unknown key "${key}"` : `"${key}" is ${hint}`));
    }
  }
  return out;
}

export function templateProblemsOf(source: YamlSource, value: unknown): ConfigProblem[] {
  return misplacedTemplates(value).map((found) => problemAt(source, found.path, found.message));
}

export function dropUnknown(value: unknown, issues: readonly Issue[]): { value: unknown; dropped: string[] } {
  const dropped: string[] = [];
  const clone: unknown = structuredClone(value);
  for (const issue of issues) {
    if (issue.code !== "unrecognized_keys") continue;
    let node: unknown = clone;
    for (const part of issue.path) {
      node = typeof node === "object" && node !== null ? (node as Record<PropertyKey, unknown>)[part] : undefined;
    }
    if (typeof node !== "object" || node === null) continue;
    for (const key of issue.keys) {
      Reflect.deleteProperty(node, key);
      dropped.push(`${[...issue.path.map(String), key].join(".")}`);
    }
  }
  return { value: clone, dropped };
}
