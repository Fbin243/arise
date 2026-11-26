export interface BuildHost {
  platform: string;
  arch: string;
  daemonArch: string;
}

export function nativeBuilder(host: BuildHost): boolean {
  return host.platform === "linux" && host.arch === "x64" && ["x86_64", "amd64"].includes(host.daemonArch);
}

export function buildMode(host: BuildHost, acknowledged: boolean): "native" | "emulated-build-only" {
  if (nativeBuilder(host)) return "native";
  if (!acknowledged)
    throw new Error("non-native Linux x64 requires --emulated-build-only; NOT native performance validated, NOT release-ready");
  return "emulated-build-only";
}

export function archivePaths(paths: string[]): string[] {
  return paths.filter((path) => !path.split("/").some((part) => [".git", ".arise", ".env"].includes(part) || part.startsWith(".env.")));
}

export function requireClean(status: string): void {
  if (status.trim())
    throw new Error("tracked or added source is uncommitted; commit before building exact HEAD (untracked files are never included)");
}

export function buildManifest(mode: string, revision: string, completed = false) {
  return {
    revision,
    platform: "linux/amd64",
    mode,
    status: completed ? "build-complete" : "incomplete",
    nativePerformance: completed && mode === "native" ? "passed-existing-binary-smoke" : "NOT native performance validated",
    daemonHealthAndExtractedSidecars: completed && mode === "native" ? "passed-existing-binary-smoke" : "not-tested",
    binaryAndBundleSizes: completed ? "passed-existing-limits" : "not-validated",
    debianControlVersion: completed ? "normalized-before-size-extraction-checksum" : "not-validated",
    linuxArm64Runtime: "not-tested-cross-compiled-only",
    releaseReady: false,
    publication: "disabled",
    gui: "not-tested",
    cleanMachine: "not-tested",
    securityApproval: "not-granted",
    checksums: "integrity-only",
    summary: "Developer build only; NOT release-ready. No publishing, signing, provenance or release aggregation.",
  };
}

export function completedManifest(raw: string, mode: string, revision: string): string {
  const actual: unknown = JSON.parse(raw);
  if (JSON.stringify(actual) !== JSON.stringify(buildManifest(mode, revision, true))) {
    throw new Error("container did not produce the expected completed build-only manifest");
  }
  return raw;
}
