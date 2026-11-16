import { mkdirSync, readFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export function ariseHome(): string {
  const home = process.env.ARISE_HOME ?? join(homedir(), ".arise");
  mkdirSync(home, { recursive: true, mode: 0o700 });
  return home;
}

export function stopFilePath(home: string): string {
  return join(home, "STOP");
}

export function parseEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const i = line.indexOf("=");
    if (i < 1) continue;
    const key = line.slice(0, i).trim();
    let val = line.slice(i + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
    out[key] = val;
  }
  return out;
}

export function loadEnv(home: string): void {
  const file = join(home, ".env");
  if (!existsSync(file)) return;
  const vars = parseEnv(readFileSync(file, "utf8"));
  for (const [k, v] of Object.entries(vars)) if (process.env[k] === undefined) process.env[k] = v;
}
