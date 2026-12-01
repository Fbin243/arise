import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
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

  it("rejects an empty version section without borrowing an older release", () => {
    expect(() => extractSection(`${CHANGELOG}\n## [2.0.0]\n`, "2.0.0")).toThrow("no section for 2.0.0");
  });

  it("adds the unsigned note with a link pinned to the tag", () => {
    const notes = renderNotes(CHANGELOG, "v1.0.0");
    expect(notes).toContain("- First thing.");
    expect(notes).toContain("unsigned by a publisher");
    expect(notes).toContain("macOS artifacts use ad-hoc signing and are not notarized");
    expect(notes).toContain("Verify the release checksum before following");
    expect(notes).toContain("Checksums provide integrity, not publisher authentication");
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

  it("discloses the limited path gate without publication approval narration", () => {
    const notes = renderNotes(CHANGELOG, "v1.0.0-rc.1");
    expect(notes).toContain("not a content or secret scan");
    expect(notes).toContain("Forbidden-path checks ran");
    expect(notes).not.toContain("Private RC publication is allowed");
    expect(notes).not.toContain("The approved private RC may publish");
    expect(notes).not.toContain("without a prior dry run");
    expect(notes).toContain("Public stable-release requirements are not waived");
    expect(notes).toContain("GUI cold-start latency");
    expect(notes).not.toContain("Content denylist scan enforced");
  });

  it("rejects a malformed tag", () => {
    expect(() => renderNotes(CHANGELOG, "1.0.0")).toThrow("must look like");
  });

  it("renders the prepared bootstrap with the approved no-reviewer risk and initial trust limits", () => {
    const changelog = readFileSync(new URL("../CHANGELOG.md", import.meta.url), "utf8");
    const notes = renderNotes(changelog, "v1.1.0");
    expect(notes).toContain(extractSection(changelog, "1.1.0"));
    expect(notes).toContain("prepared, not released");
    expect(notes).toContain("no required reviewers");
    expect(notes).toContain("Eligible tags can sign automatically without human Environment approval");
    expect(notes).toContain("Environment-scoped signing metadata and secret upload are operator-confirmed");
    expect(notes).toContain("no signing, dry run, tag or publication has occurred");
    expect(notes).toContain("Signed-manifest verification and compiled public-pin validation remain unchanged");
    expect(notes).toContain("branch deployments and manual-signing bypasses are not approved");
    expect(notes).not.toContain("Wait for supported protection before secret upload");
    expect(notes).toContain("independently authenticated channel");
    expect(notes).toContain("Older binaries with empty trust sets cannot authenticate this release automatically");
    expect(notes).toContain("arise-release-20261201T033543212Z");
    expect(notes).toContain("Source installs cannot apply upgrades");
    expect(notes).toContain("not publisher-signed or notarized");
    expect(notes).toContain("https://github.com/Fbin243/arise/blob/v1.1.0/docs/desktop.md");
    expect(notes).not.toContain("First non-prerelease version");
    expect(notes).not.toContain("This is a release candidate.");
  });

  for (const tag of ["v1.0.0", "v1.0.0-rc.1"]) {
    for (const provenance of [false, true]) {
      it(`keeps disclosures without process narration for ${tag}, provenance=${String(provenance)}`, () => {
        const notes = renderNotes(CHANGELOG, tag, provenance);
        expect(notes.startsWith("This is a release candidate.")).toBe(tag.includes("-rc."));
        expect(notes.includes("Build provenance was generated")).toBe(provenance);
        expect(notes.includes("gh attestation verify <file> --repo Fbin243/arise")).toBe(provenance);
        expect(notes.includes("attestations are not available")).toBe(!provenance);
        expect(notes).toContain("Forbidden-path checks ran");
        expect(notes).toContain("not a content or secret scan; no such scan is claimed");
        for (const disclosure of [
          "unsigned by a publisher",
          "ad-hoc signing",
          "not notarized",
          "Verify the release checksum before following",
          `https://github.com/Fbin243/arise/blob/${tag}/docs/desktop.md`,
          "Checksums provide integrity, not publisher authentication",
          "No cosign signatures or SBOM are provided",
          "CycloneDX SBOMs",
          "GUI cold-start latency",
          "dashboard-size budget",
          "clean-machine interaction remain pending, not verified",
          "Mandatory builds, checksums and extracted-sidecar smoke are required before publication",
          "headless smoke does not verify GUI installation",
          "Public stable-release requirements are not waived",
        ]) {
          expect(notes).toContain(disclosure);
        }
        for (const narration of ["approved private RC", "publication is allowed", "prior dry run", "worker", "parent", "PR23", "PR24"]) {
          expect(notes).not.toContain(narration);
        }
      });
    }
  }

  it("renders the real RC1 changelog without resurrecting preparation or missing-asset claims", () => {
    const changelog = readFileSync(new URL("../CHANGELOG.md", import.meta.url), "utf8");
    const notes = renderNotes(changelog, "v1.0.0-rc.1");
    expect(notes).toContain(extractSection(changelog, "1.0.0-rc.1"));
    expect(notes).toContain("First private release candidate, published on 2026-11-26");
    expect(notes).toContain("All eight artifact checksums were verified");
    expect(notes).toContain("one-time transition");
    expect(notes).toContain("published RC1 tag and assets are unchanged");
    expect(notes).toContain("Real-pattern content and full-history scans remain mandatory");
    expect(notes).toContain("RC soak remain unverified");
    expect(notes).not.toContain("Debian release-candidate packages now use control versions");
    expect(notes).not.toContain("prepared for publication");
    expect(notes).not.toContain("Hosted release bundles");
    expect(notes).not.toContain("approved private RC");
    expect(notes).not.toContain("prior dry run");
  });

  it("renders the prepared RC2 changes without copying the RC1 history or claiming publication", () => {
    const changelog = readFileSync(new URL("../CHANGELOG.md", import.meta.url), "utf8");
    const notes = renderNotes(changelog, "v1.0.0-rc.2");
    expect(notes).toContain(extractSection(changelog, "1.0.0-rc.2"));
    expect(notes).toContain("Debian release-candidate packages now use control versions");
    expect(notes).toContain("1.0.0~rc.2");
    expect(notes).toContain("published RC1 assets remain unchanged");
    expect(notes).toContain("https://github.com/Fbin243/arise/blob/v1.0.0-rc.2/docs/desktop.md#debian-release-candidate-upgrades");
    expect(notes).toContain("Mandatory builds, checksums and extracted-sidecar smoke");
    expect(notes).not.toContain("First private release candidate");
    expect(notes).not.toContain("All eight artifact checksums were verified");
    expect(notes).not.toContain("prepared for publication");
    expect(notes).not.toContain("not yet published");
    expect(notes).not.toContain("approved private RC");
  });
});
