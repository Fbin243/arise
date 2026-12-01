import { CliError } from "./output.js";

export function normalizeArguments(raw: string[]): { args: string[]; json: boolean; deprecated: boolean } {
  const args: string[] = [];
  const command = raw.filter((arg) => !["--json", "--json=true", "--json=false"].includes(arg));
  const packConfig = command[0] === "pack" && command[1] === "config";
  let json = false;
  let deprecated = false;
  for (let index = 0; index < raw.length; index++) {
    const arg = raw[index];
    if (arg === undefined) continue;
    if (arg === "--") {
      args.push(...raw.slice(index));
      break;
    }
    const token = normalizeToken(arg, raw[index + 1], packConfig);
    args.push(...token.args);
    index += token.consumed;
    json ||= token.json;
    deprecated ||= token.deprecated;
  }
  return { args, json, deprecated };
}

function normalizeToken(arg: string, next: string | undefined, packConfig: boolean) {
  if (arg === "--json=true" || arg === "--json") {
    if (packConfig && arg === "--json" && next !== undefined && /^[{[]/u.test(next.trimStart())) {
      return { args: ["--config-json", next], consumed: 1, json: false, deprecated: true };
    }
    return { args: [], consumed: 0, json: true, deprecated: false };
  }
  if (arg === "--json=false") return { args: [], consumed: 0, json: false, deprecated: false };
  if (arg.startsWith("--json=")) {
    if (!packConfig) throw new CliError("INVALID_ARGUMENT", "--json is a boolean output flag");
    return { args: ["--config-json", arg.slice(7)], consumed: 0, json: false, deprecated: true };
  }
  return { args: [arg], consumed: 0, json: false, deprecated: false };
}
