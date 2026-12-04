import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { extractSection } from "./release-notes.ts";
import { publicationFields, releasePublication } from "./release-publication.ts";

const date = "2026-12-02T08:09:10.123Z";
const changelog = "# Changelog\n\n## [1.2.0-rc.1]\n\n### Fixed\n\nExact candidate notes.\n\n## [1.2.0]\n\nStable notes.\n";

test("uses the authoritative versioned changelog section unchanged for stable and candidate publications", () => {
  expect(releasePublication("v1.2.0-rc.1", changelog, date)).toEqual({
    notes: "### Fixed\n\nExact candidate notes.",
    publishedAt: date,
  });
  expect(releasePublication("v1.2.0", changelog, date)).toEqual({ notes: "Stable notes.", publishedAt: date });
  expect(releasePublication("v1.2.0-rc.2", changelog, date).notes).toBe("Stable notes.");
  expect(() => releasePublication("v2.0.0", changelog, date)).toThrow("CHANGELOG");
  expect(() => releasePublication("v1.2.0", "## [1.2.0]\n\n", date)).toThrow("CHANGELOG");
  expect(() => releasePublication("../unsafe", changelog, date)).toThrow("tag");
});

test("requires nonempty notes and a canonical UTC RFC3339 publication date without inventing fallback data", () => {
  expect(publicationFields({ notes: "  Authoritative notes.\n", publishedAt: date })).toEqual({
    notes: "  Authoritative notes.\n",
    pub_date: date,
  });
  expect(() => publicationFields(undefined)).toThrow("notes");
  for (const notes of ["", " \n\t"]) expect(() => publicationFields({ notes, publishedAt: date })).toThrow("notes");
  for (const publishedAt of ["", "invalid", "2026-12-02", "2026-12-02T08:09:10", "2026-02-30T08:09:10.123Z"]) {
    expect(() => publicationFields({ notes: "Notes", publishedAt })).toThrow("RFC3339");
  }
});

test("production publication reads the checked-out changelog and captures one current UTC issuance timestamp", () => {
  const text = readFileSync(new URL("../CHANGELOG.md", import.meta.url), "utf8");
  const version = /^## \[(\d+\.\d+\.\d+(?:-rc\.\d+)?)\]/m.exec(text)?.[1];
  if (version === undefined) throw new Error("missing changelog version");
  const before = Date.now();
  const publication = releasePublication(`v${version}`);
  expect(publication.notes).toBe(extractSection(text, version));
  expect(new Date(publication.publishedAt).toISOString()).toBe(publication.publishedAt);
  expect(Date.parse(publication.publishedAt)).toBeGreaterThanOrEqual(before);
  expect(Date.parse(publication.publishedAt)).toBeLessThanOrEqual(Date.now());
});
