import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type AppEnv, createEnv, parseEnv } from "../app/env.js";
import type { Vars } from "./env.js";

const WEBHOOK_SECRET = "ARISE_WEBHOOK_SECRET";
const GITHUB_TOKEN = "GITHUB_TOKEN";

export function readDotEnv(home: string): Vars {
  const file = join(home, ".env");
  return existsSync(file) ? parseEnv(readFileSync(file, "utf8")) : {};
}

export function webhookSecretFile(home: string): string {
  return join(home, "state", "webhook-secret");
}

export function ensureWebhookSecret(home: string, env: AppEnv): void {
  if ((env.get(WEBHOOK_SECRET) ?? "") !== "") return;
  const file = webhookSecretFile(home);
  const stored = existsSync(file) ? readFileSync(file, "utf8").trim() : "";
  const secret = stored === "" ? randomBytes(24).toString("hex") : stored;
  if (stored === "") {
    mkdirSync(join(home, "state"), { recursive: true, mode: 0o700 });
    writeFileSync(file, `${secret}\n`, { mode: 0o600 });
    chmodSync(file, 0o600);
  }
  env.set(WEBHOOK_SECRET, secret);
}

export async function loadSecrets(home: string, processVars: Vars, githubToken: () => Promise<string>): Promise<AppEnv> {
  const env = createEnv({ ...readDotEnv(home), ...processVars });
  ensureWebhookSecret(home, env);
  if ((env.get(GITHUB_TOKEN) ?? "") === "") {
    const token = await githubToken();
    if (token !== "") env.set(GITHUB_TOKEN, token);
  }
  return env;
}
