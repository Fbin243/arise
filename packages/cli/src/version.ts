import { readFileSync } from "node:fs";

export function parseVersion(raw: string): string {
  const data: unknown = JSON.parse(raw);
  if (typeof data === "object" && data !== null && "version" in data && typeof data.version === "string") {
    return data.version;
  }
  throw new Error("package.json has no version");
}

export function cliVersion(): string {
  return parseVersion(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
}

export function versionSummary(): string {
  return `arise ${cliVersion()} (api 1, config 1)`;
}
