import pkg from "../package.json" with { type: "json" };

export function cliVersion(): string {
  return pkg.version;
}

export function versionSummary(): string {
  return `arise ${cliVersion()} (api 1, config 1)`;
}
