import { describe, expect, it } from "bun:test";
import { extractSection, renderNotes } from "./release-notes.ts";

const CHANGELOG = `# Changelog

## [1.1.0] - Unreleased

Next.

## [1.0.0-rc.1] - 2026-01-02

Candidate notes.

## [1.0.0] - 2026-01-01

### Added

- First thing.

## [0.9.0] - 2025-12-01

Old.
`;

describe("release notes", () => {
  it("extracts the exact section", () => {
    expect(extractSection(CHANGELOG, "1.0.0")).toBe("### Added\n\n- First thing.");
    expect(extractSection(CHANGELOG, "1.0.0-rc.1")).toBe("Candidate notes.");
  });

  it("falls back to the base version for a release candidate", () => {
    expect(extractSection(CHANGELOG, "1.0.0-rc.2")).toBe("### Added\n\n- First thing.");
  });

  it("fails when no section exists", () => {
    expect(() => extractSection(CHANGELOG, "2.0.0")).toThrow("no section for 2.0.0");
  });

  it("adds the unsigned note with a link pinned to the tag", () => {
    const notes = renderNotes(CHANGELOG, "v1.0.0");
    expect(notes).toContain("- First thing.");
    expect(notes).toContain("unsigned");
    expect(notes).toContain("https://github.com/Fbin243/arise/blob/v1.0.0/docs/desktop.md");
    expect(notes).not.toContain("release candidate");
  });

  it("labels release candidates", () => {
    expect(renderNotes(CHANGELOG, "v1.0.0-rc.1").startsWith("This is a release candidate.")).toBe(true);
  });

  it("only claims attestations when the provenance job succeeded", () => {
    expect(renderNotes(CHANGELOG, "v1.0.0")).toContain("attestations are not available");
    expect(renderNotes(CHANGELOG, "v1.0.0", true)).toContain("Build provenance was generated");
    expect(renderNotes(CHANGELOG, "v1.0.0", true)).toContain("No cosign signatures or SBOM");
  });

  it("discloses missing content scan and pending private RC validation without waiving public release gates", () => {
    const notes = renderNotes(CHANGELOG, "v1.0.0-rc.1");
    expect(notes).toContain("**WARNING: Content denylist scan was not performed");
    expect(notes).toContain("history scans are mandatory before making the repository public");
    expect(notes).toContain("without a prior dry run");
    expect(notes).toContain("Public stable-release requirements are not waived");
    expect(notes).toContain("GUI cold-start latency");
    const scanned = renderNotes(CHANGELOG, "v1.0.0-rc.1", false, true);
    expect(scanned).toContain("Content denylist scan enforced");
    expect(scanned).not.toContain("Content denylist scan was not performed");
  });

  it("rejects a malformed tag", () => {
    expect(() => renderNotes(CHANGELOG, "1.0.0")).toThrow("must look like");
  });
});
