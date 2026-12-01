export interface VersionDisplay {
  text: string;
  tone: "ok" | "stale" | "unavailable";
  title: string;
}

export function versionDisplay(version: string | undefined, failed: boolean): VersionDisplay {
  if (version === undefined) {
    return { text: "Version unavailable", tone: "unavailable", title: "The daemon version could not be read" };
  }
  if (failed) {
    return { text: `v${version} (disconnected)`, tone: "stale", title: "Last known daemon version; the daemon is not reachable" };
  }
  return { text: `v${version}`, tone: "ok", title: "Running Arise daemon version" };
}
