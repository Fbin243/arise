import { readFileSync } from "node:fs";
import { extractSection } from "./release-notes.ts";
import { tagVersion } from "./release.ts";

export interface ReleasePublication {
  notes: string;
  publishedAt: string;
}

export function publicationFields(value: ReleasePublication | undefined): { notes: string; pub_date: string } {
  if (value === undefined || typeof value.notes !== "string" || value.notes.trim() === "") {
    throw new Error("updater publication requires release notes");
  }
  const date = new Date(value.publishedAt);
  if (!Number.isFinite(date.valueOf()) || date.toISOString() !== value.publishedAt) {
    throw new Error("updater publication requires a canonical UTC RFC3339 date");
  }
  return { notes: value.notes, pub_date: value.publishedAt };
}

export function releasePublication(
  tag: string,
  changelog = readFileSync(new URL("../CHANGELOG.md", import.meta.url), "utf8"),
  publishedAt = new Date().toISOString(),
): ReleasePublication {
  const publication = { notes: extractSection(changelog, tagVersion(tag)), publishedAt };
  publicationFields(publication);
  return publication;
}
