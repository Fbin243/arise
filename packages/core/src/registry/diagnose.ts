import type { ZodError } from "zod/v4";
import { type ConfigProblem, type PathKey, type YamlSource, misplacedTemplates, problemAt } from "./yaml-source.js";

type Issue = ZodError["issues"][number];

export const REMOVED_KEYS: Record<string, string> = {
  verdict: "use typed outputs on the agent step and route with on.revise.when",
  onlyOnLoop: "use when: with an expression such as input.given == true",
  transform: "use a parser: script that returns events",
  payloadMap: "use payload: with {{ event.field }} lookups",
  react: "use on.fail with goto, or a trigger",
  until: "use a scoped trigger calling wait.resolve with outcome: success",
  failOn: "use a scoped trigger calling wait.resolve with outcome: fail",
  poll: "use watch: { uses, with, every }",
  signature: "use verify: { hmac-sha256: { secret, header } }",
  rateLimitPerMin: "use rateLimit: 60/min",
  timeoutMin: "use timeout: 20m",
  idleMin: "use idle: 5m",
  maxWaitMin: "use maxWait: 1h",
  remindMin: "use remind: 1h",
  timeoutSec: "use timeout: 30s",
  kind: "use uses: and with:",
  bot: "use agent:",
  actions: "use then:",
  action: "use then: { uses, with }",
  filter: "use match: for equality on webhook fields",
  integrations: "use modules:",
  extensions: "use modules:",
  access: "use permissions:",
};

export function unsupportedHint(key: string, path: readonly PropertyKey[]): string | undefined {
  if (path.length === 1 && path[0] === "workspace") return "use workspace.base or workspace.keep";
  if (path.length === 0 && key === "pipeline")
    return "there is no default pipeline; list routes: with a pipeline entry and a final else: reject";
  return REMOVED_KEYS[key];
}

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
      const hint = unsupportedHint(key, path);
      out.push(problemAt(source, [...path, key], hint === undefined ? `unknown key "${key}"` : `"${key}" unsupported key, ${hint}`));
    }
  }
  return out;
}

export function templateProblemsOf(source: YamlSource, value: unknown): ConfigProblem[] {
  return misplacedTemplates(value).map((found) => problemAt(source, found.path, found.message));
}
