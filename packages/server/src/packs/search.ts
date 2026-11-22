import { existsSync, readFileSync } from "node:fs";
import { z } from "zod";
import { PACK_ID } from "./manifest.js";

export const GITHUB_TOPIC = "arise-pack";

const IndexEntrySchema = z
  .object({
    id: z.string().regex(PACK_ID),
    description: z.string().default(""),
    source: z.string().min(1),
    version: z.string().optional(),
    tags: z.array(z.string()).default([]),
  })
  .strict();

const IndexSchema = z.object({ version: z.literal(1), packs: z.array(IndexEntrySchema) }).strict();

export interface PackListing {
  id: string;
  description: string;
  source: string;
  version: string | null;
  tags: string[];
  from: string;
}

export interface SearchOptions {
  fetch: (url: string) => Promise<Response>;
  githubApi: string;
  indexes: readonly string[];
  github: boolean;
}

export interface SearchResult {
  results: PackListing[];
  problems: string[];
}

async function readIndex(location: string, fetcher: SearchOptions["fetch"]): Promise<unknown> {
  if (/^https?:\/\//.test(location)) {
    const response = await fetcher(location);
    if (!response.ok) throw new Error(`HTTP ${String(response.status)}`);
    return response.json();
  }
  if (!existsSync(location)) throw new Error("no such file");
  return JSON.parse(readFileSync(location, "utf8"));
}

async function fromIndex(location: string, options: SearchOptions): Promise<PackListing[]> {
  const parsed = IndexSchema.safeParse(await readIndex(location, options.fetch));
  if (!parsed.success) throw new Error(parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; "));
  return parsed.data.packs.map((entry) => ({
    id: entry.id,
    description: entry.description,
    source: entry.source,
    version: entry.version ?? null,
    tags: entry.tags,
    from: location,
  }));
}

const RepoSchema = z.object({
  full_name: z.string(),
  description: z.string().nullable().default(""),
  topics: z.array(z.string()).default([]),
});

async function fromGithub(query: string, options: SearchOptions): Promise<PackListing[]> {
  const q = encodeURIComponent(`topic:${GITHUB_TOPIC}${query === "" ? "" : ` ${query}`}`);
  const response = await options.fetch(`${options.githubApi.replace(/\/+$/, "")}/search/repositories?q=${q}&per_page=50`);
  if (!response.ok) throw new Error(`HTTP ${String(response.status)}`);
  const body = z.object({ items: z.array(RepoSchema) }).parse(await response.json());
  return body.items.map((repo) => ({
    id: repo.full_name.toLowerCase(),
    description: repo.description ?? "",
    source: `github:${repo.full_name}`,
    version: null,
    tags: repo.topics,
    from: "github topic arise-pack",
  }));
}

function matches(listing: PackListing, query: string): boolean {
  if (query === "") return true;
  const needle = query.toLowerCase();
  return [listing.id, listing.description, ...listing.tags].some((text) => text.toLowerCase().includes(needle));
}

export async function searchPacks(query: string, options: SearchOptions): Promise<SearchResult> {
  const problems: string[] = [];
  const results: PackListing[] = [];
  const sources: Array<[string, () => Promise<PackListing[]>]> = options.indexes.map((location) => [
    location,
    () => fromIndex(location, options),
  ]);
  if (options.github) sources.push(["github topic arise-pack", () => fromGithub(query, options)]);
  for (const [label, load] of sources) {
    try {
      results.push(...(await load()).filter((listing) => matches(listing, query)));
    } catch (error) {
      problems.push(`${label}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  const unique = new Map(results.map((listing) => [`${listing.id}|${listing.source}`, listing]));
  return { results: [...unique.values()], problems };
}
