import { webAddress } from "./link-destination";

interface Repository {
  base: string;
  host: "github" | "gitlab";
}

interface Evidence {
  repository: Repository;
  change?: { number: string; href: string };
}

export type RepositoryContext =
  | { kind: "verified"; repository: Repository; change?: Evidence["change"] }
  | { kind: "ambiguous" };

const slug = /^[\w-]+\/[\w.-]+$/;
const githubPath = /^\/([\w-]+\/[\w.-]+)(?:\/(pull|issues)\/([1-9]\d*))?\/?$/;
const gitlabPath = /^\/([\w.-]+(?:\/[\w.-]+)+?)(?:\/-\/(merge_requests|issues)\/([1-9]\d*))?\/?$/;

function evidenceOf(value: unknown, githubSlug: boolean): Evidence | null {
  if (typeof value !== "string") return null;
  if (githubSlug && slug.test(value)) return evidenceOf(`https://github.com/${value}`, false);
  const url = webAddress(value);
  if (!url || url.port) return null;
  const host = url.hostname === "github.com" ? "github" : url.hostname === "gitlab.com" ? "gitlab" : null;
  if (!host) return null;
  const [, path, section, number] = url.pathname.match(host === "github" ? githubPath : gitlabPath) ?? [];
  if (!path) return null;
  const repository: Repository = { base: `https://${url.hostname}/${path.replace(/\.git$/i, "")}`, host };
  if (number && (section === "pull" || section === "merge_requests")) {
    return { repository, change: { number, href: url.href } };
  }
  return { repository };
}

export function repositoryContext(fields: Record<string, unknown>): RepositoryContext | undefined {
  const evidence = [
    evidenceOf(fields["pr.url"], false),
    evidenceOf(fields["mr.url"], false),
    evidenceOf(fields["pr.repo"], true),
    ...["repo.url", "repository.url", "repoUrl", "repositoryUrl", "repo", "repository"].map((key) => evidenceOf(fields[key], fields["provider"] === "github")),
  ].filter((entry) => entry !== null);
  const first = evidence[0];
  if (!first) return undefined;
  if (evidence.some(({ repository }) => repository.base.toLowerCase() !== first.repository.base.toLowerCase())) return { kind: "ambiguous" };
  const changes = evidence.flatMap(({ change }) => change ? [change] : []);
  const change = changes[0];
  if (changes.some((item) => item.number !== change?.number)) return { kind: "ambiguous" };
  return { kind: "verified", repository: first.repository, change };
}

export const referencePattern = /^(?:(PR|MR) )?([#!])([1-9]\d*)$/i;

export function resolveReference(value: string, context: RepositoryContext | undefined): { href?: string; blockedReason?: string } {
  const [, label, mark, number] = value.match(referencePattern) ?? [];
  if (!number) return { href: value };
  if (!context) return { blockedReason: `Cannot open ${value}: the repository is unknown. Use a full issue or pull request URL.` };
  if (context.kind === "ambiguous") return { blockedReason: `Cannot open ${value}: repository metadata conflicts. Use a full URL.` };
  const { repository: { base, host }, change } = context;
  const type = label?.toLowerCase();
  if (host === "github" && (type === "mr" || mark === "!")) {
    return { blockedReason: `Cannot open ${value}: merge request syntax is not supported for this repository.` };
  }
  const pull = type !== undefined || mark === "!";
  if (change?.number === number && (pull || host === "github")) return { href: change.href };
  if (host === "gitlab") return { href: `${base}/-/${pull ? "merge_requests" : "issues"}/${number}` };
  return { href: `${base}/${pull ? "pull" : "issues"}/${number}` };
}
