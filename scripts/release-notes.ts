import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { isPrerelease, tagVersion } from "./release.ts";

const REPO_URL = "https://github.com/Fbin243/arise";

function sectionFor(changelog: string, version: string): string | undefined {
  const lines = changelog.split("\n");
  const start = lines.findIndex((line) => line.startsWith(`## [${version}]`));
  if (start === -1) return undefined;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith("## ["));
  return (end === -1 ? rest : rest.slice(0, end)).join("\n").trim();
}

export function extractSection(changelog: string, version: string): string {
  const base = version.split("-")[0] ?? version;
  const section = sectionFor(changelog, version) ?? sectionFor(changelog, base);
  if (section === undefined || section === "") throw new Error(`CHANGELOG.md has no section for ${version}`);
  return section;
}

export function renderNotes(changelog: string, tag: string, provenance = false, contentScan = false): string {
  const version = tagVersion(tag);
  const desktop = `${REPO_URL}/blob/${tag}/docs/desktop.md`;
  const note = `Desktop bundles are unsigned by a publisher; macOS artifacts use ad-hoc signing and are not notarized. Verify the release checksum before following the [Desktop app](${desktop}) installation instructions. Checksums provide integrity, not publisher authentication.`;
  const status = isPrerelease(version) ? "This is a release candidate.\n\n" : "";
  const supply = provenance
    ? "Build provenance was generated: verify downloaded assets with `gh attestation verify <file> --repo Fbin243/arise`."
    : "Build provenance attestations are not available for this private-repository release. SHA256SUMS checks integrity, not publisher identity.";
  const scan = contentScan
    ? "Content denylist scan enforced with configured patterns."
    : "**WARNING: Content denylist scan was not performed because patterns are unavailable.** Forbidden-path checks ran; real-pattern content and history scans are mandatory before making the repository public.";
  const pending =
    "Cosign signatures, CycloneDX SBOMs, GUI cold-start latency, dashboard-size budget and clean-machine interaction remain pending, not verified. Mandatory builds, checksums and extracted-sidecar smoke are required before publication; headless smoke does not verify GUI installation. Public stable-release requirements are not waived.";
  return `${status}${extractSection(changelog, version)}\n\n---\n\n${scan}\n\n${note}\n\n${supply} No cosign signatures or SBOM are provided.\n\n${pending}\n`;
}

if (import.meta.main) {
  try {
    const [tag, file] = process.argv.slice(2);
    if (tag === undefined) throw new Error("usage: bun scripts/release-notes.ts <tag> [changelog]");
    const path = resolve(file ?? `${import.meta.dir}/../CHANGELOG.md`);
    process.stdout.write(
      renderNotes(readFileSync(path, "utf8"), tag, Bun.env["ARISE_PROVENANCE"] === "true", Bun.env["ARISE_CONTENT_SCAN"] === "true"),
    );
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
